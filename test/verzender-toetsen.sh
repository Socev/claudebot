#!/usr/bin/env bash
# Toetst de Code-knoop Toetsen van n8n "AI - Facturen-verzender" (tools/n8n/facturen-verzender-toetsen.js; wv921 bron pot + eigen
# verzendgeheim). Draait de code zoals n8n hem draait ($input, this.helpers, $getWorkflowStaticData) met nep-bestanden. Toetst ook dat
# POT_VZ_TOETSEN_SHA in server.js de sha256 van precies dit bestand is (de pod vergelijkt die vóór elke batch met de gepubliceerde code).
# Gebruik: bash test/verzender-toetsen.sh
set -u
cd "$(dirname "$0")/.." || exit 1
node --no-warnings - <<'JS'
const fs = require('fs'), crypto = require('crypto');
const code = fs.readFileSync('tools/n8n/facturen-verzender-toetsen.js', 'utf8');
let goed = 0, fout = 0;
function toets(naam, ok, extra) { if (ok) goed++; else fout++; console.log((ok ? 'GROEN ' : 'ROOD  ') + naam + (!ok && extra !== undefined ? '  [' + JSON.stringify(extra).slice(0, 400) + ']' : '')); }
const OUD = 'oud-geheim-mailconcept', NIEUW = 'nieuw-verzendgeheim';
const PDF = Buffer.from('%PDF-1.3\n...\n%%EOF');
async function draai(body, files, o) {
  o = o || {};
  const src = (o.code || code).replace('const nu = Date.now();', `const nu = ${o.nu || Date.parse('2026-11-02T08:30:00Z')};`);
  const binary = {};
  (files || []).forEach((f, i) => { binary['b' + i] = { fileName: f.naam, data: 'x' }; });
  // zoals de workflow: IF *Verzendgeheim?* (sha256) → *Merk verzendgeheim* zet json.verzendgeheim; een veld in body telt niet
  const item = { json: Object.assign({ body }, body.secret === NIEUW ? { verzendgeheim: true } : {}), binary: files && files.length ? binary : undefined };
  const sd = o.sd || {};
  const f = new Function('$input', '$getWorkflowStaticData', 'require', `return (async function () {\n${src}\n}).call(this);`);
  const ctx = { helpers: { getBinaryDataBuffer: async (i, k) => files[Number(k.slice(1))].bytes } };
  const uit = await f.call(ctx, { first: () => item }, () => sd, (m) => { throw new Error(`Module '${m}' is disallowed`); });   // n8n-taakomgeving: geen require
  return uit[0];
}
const pot = (x) => Object.assign({ secret: NIEUW, bron: 'pot', modus: 'versturen', ref: 'POT12', aan: 'praktijkmanager@huisartskortegeer.nl', onderwerp: 'Factuur SLOEL - Correctie doorbelaste huur 2026', bericht: 'Hallo allen,\n\nBij deze ...', van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
const een = [{ naam: 'SLOEL - 2026033 - Huisartsenpraktijk Korte Geer.pdf', bytes: PDF }];
(async () => {
  let r = await draai(pot(), een);
  toets('pot + eigen geheim + adres op de lijst → in orde, pad pot, één bijlage', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1 && r.binary.bijlage_0.mimeType === 'application/pdf' && r.json.van === '"David Schaap" <dokterschaap@gmail.com>', r.json);
  toets('het geheim gaat niet verder de workflow in', !JSON.stringify(r.json).includes(NIEUW));
  r = await draai(pot({ secret: OUD, verzendgeheim: true }), een);
  toets('verzendgeheim als veld in de body meesturen telt niet → 401', r.json.toets.status === 401, r.json.toets);
  toets('Toetsen gebruikt geen require (n8n staat crypto niet toe)', !/\brequire\s*\(/.test(code.replace(/\/\/.*$/gm, '')));
  r = await draai(pot({ secret: OUD }), een);
  toets('oud geheim + versturen (pot) → 401', r.json.toets.status === 401 && r.json.toets.code === 'secret' && !r.binary, r.json.toets);
  r = await draai({ secret: OUD, modus: 'versturen', aan: 'd.schaap+facturentest@gmail.com', token: 'FV0123456789abcdef', onderwerp: 'x [ref FV0123456789abcdef]', bericht: 'b' }, een);
  toets('oud geheim + versturen (facturen) → 401', r.json.toets.status === 401, r.json.toets);
  r = await draai({ secret: NIEUW, modus: 'concept', aan: 'd.schaap+facturentest@gmail.com', token: 'FV0123456789abcdef', onderwerp: 'x [ref FV0123456789abcdef]', bericht: 'b' }, een);
  toets('eigen geheim voor iets anders dan pot-versturen → 403', r.json.toets.status === 403 && r.json.toets.code === 'secret', r.json.toets);
  r = await draai(pot({ aan: 'iemand@anders.example' }), een);
  toets('pot: adres buiten de lijst → 403', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(pot({ cc: 'iemand@anders.example' }), een);
  toets('pot: cc buiten de lijst → 403 (Fable #9)', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(pot({ cc: 'facturen@hapleusden.nl' }), een);
  toets('pot: cc binnen de lijst → in orde', r.json.toets.fout === null && r.json.cc === 'facturen@hapleusden.nl', r.json.toets);
  r = await draai(pot(), [een[0], { naam: 'tweede.pdf', bytes: PDF }]);
  toets('pot: twee bijlagen → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(pot(), [{ naam: 'x.xml', bytes: Buffer.from('<a/>') }]);
  toets('pot: geen PDF → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(pot(), [{ naam: 'x.pdf', bytes: Buffer.from('MZ....') }]);
  toets('pot: .pdf zonder %PDF → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(pot({ van: 'iemand@anders.example' }), een);
  toets('pot: andere afzender → 400', r.json.toets.status === 400 && r.json.toets.code === 'van', r.json.toets);
  r = await draai(pot({ bcc: 'x@y.example' }), een);
  toets('pot: bcc → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(pot({ ref: 'FV0123' }), een);
  toets('pot: ongeldige ref → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(pot({ onderwerp: 'a\nBcc: x@y.example' }), een);
  toets('pot: regeleinde in het onderwerp → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(pot(), een, { code: code.replace('const VERSTUREN_POT = true;', 'const VERSTUREN_POT = false;') });
  toets('pot: VERSTUREN_POT uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  const T = Date.parse('2026-11-02T08:30:00Z');
  r = await draai(pot(), een, { sd: { pot: Array.from({ length: 24 }, () => T - 1000) } });
  toets('pot: plafond 24 per 24 uur → 429', r.json.toets.status === 429, r.json.toets);
  r = await draai(pot(), een, { sd: { pot: Array.from({ length: 24 }, () => T - 90000000), gemaakt: Array.from({ length: 30 }, () => T) } });
  toets('pot: oude verzendingen tellen niet; plafond per bron (facturen-teller raakt pot niet)', r.json.toets.fout === null, r.json.toets);
  for (const [nu, wat] of [['2026-11-02T07:59:00Z', 'ma 08:59'], ['2026-11-02T11:00:00Z', 'ma 12:00'], ['2026-10-31T09:00:00Z', 'zaterdag'], ['2026-12-25T09:00:00Z', '1e Kerstdag'], ['2026-04-06T08:00:00Z', '2e Paasdag']]) {
    r = await draai(pot(), een, { nu: Date.parse(nu) });
    toets('pot buiten het venster (' + wat + ') → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  }
  r = await draai(pot(), een, { nu: Date.parse('2026-10-23T09:59:00Z') });
  toets('pot binnen het venster in de zomertijd (vr 11:59) → in orde', r.json.toets.fout === null, r.json.toets);
  r = await draai({ secret: OUD, modus: 'concept', aan: 'd.schaap+facturentest@gmail.com', token: 'FV0123456789abcdef', onderwerp: 'x [ref FV0123456789abcdef]', bericht: 'b' }, een, { nu: Date.parse('2026-10-31T22:00:00Z') });
  toets('facturen ongewijzigd: concept met oud geheim aan de testalias → in orde, pad facturen', r.json.toets.fout === null && r.json.toets.pad === 'facturen', r.json.toets);
  r = await draai({ secret: OUD, modus: 'concept', aan: 'praktijkmanager@huisartskortegeer.nl', token: 'FV0123456789abcdef', onderwerp: 'x [ref FV0123456789abcdef]', bericht: 'b' }, een);
  toets('facturen kan niet naar een praktijkadres (lijsten per bron)', r.json.toets.status === 403, r.json.toets);
  r = await draai({ secret: OUD, bron: 'pot', modus: 'concept', aan: 'praktijkmanager@huisartskortegeer.nl', ref: 'POT1', onderwerp: 'x', bericht: 'b', van: '"David Schaap" <dokterschaap@gmail.com>' }, een);
  toets('pot met concept en oud geheim → 400, geen pad pot (pot kent alleen versturen)', r.json.toets.status === 400 && r.json.toets.pad !== 'pot' && !r.binary, r.json.toets);
  r = await draai(Object.assign(pot({ modus: 'concept' })), een);
  toets('pot met concept en eigen geheim → geweigerd', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  // ── wv2316: bron boekstuk (één adres, één PDF, plafond 2 per 30 dagen, venster, zelfde eigen geheim als pot) ──
  const bs = (x) => Object.assign({ secret: NIEUW, bron: 'boekstuk', modus: 'versturen', ref: 'BS202612', aan: 'a.schaap@actasynergia.nl', onderwerp: 'Boekstuk Google Home Premium Advanced december 2026 — Tolgaarde', bericht: 'Beste pa,\n\nHierbij ...', van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  const bsPdf = [{ naam: 'Boekstuk-Google-Home-2026-12.pdf', bytes: PDF }];
  let sdB = {};
  r = await draai(bs(), bsPdf, { sd: sdB });
  toets('boekstuk + eigen geheim + Andrés adres → in orde, pad pot (verzendtak), één bijlage', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1 && r.json.aan === 'a.schaap@actasynergia.nl' && r.json.ref === 'BS202612', r.json.toets);
  toets('boekstuk: geslaagde toets telt mee voor het plafond', Array.isArray(sdB.boekstuk) && sdB.boekstuk.length === 1, sdB);
  r = await draai(bs({ aan: 'praktijkmanager@huisartskortegeer.nl' }), bsPdf);
  toets('boekstuk: ander adres (ook al staat het op de pot-lijst) → 403', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst' && !r.binary, r.json.toets);
  r = await draai(bs({ aan: 'a.schaap@actasynergia.nl, d.schaap+facturentest@gmail.com' }), bsPdf);
  toets('boekstuk: twee adressen → 400', r.json.toets.status === 400 && r.json.toets.code === 'aan', r.json.toets);
  r = await draai(bs({ aan: 'd.schaap+facturentest@gmail.com', ref: 'BSP202611' }), bsPdf);
  toets('boekstuk: proef naar de testalias → in orde', r.json.toets.fout === null && r.json.toets.pad === 'pot', r.json.toets);
  r = await draai(bs(), [bsPdf[0], { naam: 'tweede.pdf', bytes: PDF }]);
  toets('boekstuk: twee bijlagen → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(bs(), [{ naam: 'groot.pdf', bytes: Buffer.concat([PDF, Buffer.alloc(260 * 1024)]) }]);
  toets('boekstuk: PDF groter dan 250 KB → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(bs(), bsPdf, { sd: { boekstuk: [T - 86400000, T - 20 * 86400000] } });
  toets('boekstuk: plafond 2 per 30 dagen → 429', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(bs(), bsPdf, { sd: { boekstuk: [T - 31 * 86400000, T - 40 * 86400000] } });
  toets('boekstuk: verzendingen ouder dan 30 dagen tellen niet', r.json.toets.fout === null, r.json.toets);
  r = await draai(bs(), bsPdf, { sd: { pot: Array.from({ length: 24 }, () => T - 1000) } });
  toets('boekstuk telt mee in het dagplafond van de verzendtak (24) → 429', r.json.toets.status === 429, r.json.toets);
  r = await draai(bs({ secret: OUD }), bsPdf);
  toets('boekstuk met het oude geheim → 401', r.json.toets.status === 401 && r.json.toets.code === 'secret', r.json.toets);
  r = await draai(bs({ modus: 'concept' }), bsPdf);
  toets('boekstuk met modus concept → geweigerd, geen pad pot', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  r = await draai(bs({ cc: 'a.schaap@actasynergia.nl' }), bsPdf);
  toets('boekstuk: cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(bs({ onderwerp: 'Factuur december' }), bsPdf);
  toets('boekstuk: ander onderwerp → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(bs({ ref: 'POT12' }), bsPdf);
  toets('boekstuk: ref zonder BS + JJJJMM → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(bs({ van: 'iemand@anders.example' }), bsPdf);
  toets('boekstuk: andere afzender → 400', r.json.toets.status === 400 && r.json.toets.code === 'van', r.json.toets);
  r = await draai(bs(), [{ naam: 'x.xml', bytes: Buffer.from('<a/>') }]);
  toets('boekstuk: geen PDF → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(bs(), bsPdf, { nu: Date.parse('2026-12-05T09:00:00Z') });
  toets('boekstuk op zaterdag → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(bs(), bsPdf, { nu: Date.parse('2026-12-03T11:00:00Z') });
  toets('boekstuk do 12:00 → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(bs(), bsPdf, { code: code.replace('const VERSTUREN_BOEKSTUK = true;', 'const VERSTUREN_BOEKSTUK = false;') });
  toets('boekstuk: VERSTUREN_BOEKSTUK uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  r = await draai(pot(), een, { code: code.replace('const VERSTUREN_BOEKSTUK = true;', 'const VERSTUREN_BOEKSTUK = false;') });
  toets('pot ongewijzigd als boekstuk uit staat', r.json.toets.fout === null && r.json.toets.pad === 'pot', r.json.toets);
  r = await draai(pot({ aan: 'a.schaap@actasynergia.nl' }), een);
  toets('pot kan niet naar Andrés adres (lijsten per bron)', r.json.toets.status === 403, r.json.toets);
  toets('server.js: geen overgangshashes meer (wv4243), alleen POT_VZ_TOETSEN_SHA', !/POT_VZ_TOETSEN_(SHA_VORIG|BOEKSTUK|SEPA|DIRECT|NOGBETALEN)\b/.test(require(require('path').resolve('test/server-bron.js')).plat()) && /function potVzToetsenMag\(ts\) \{ return ts === POT_VZ_TOETSEN_SHA; \}/.test(require(require('path').resolve('test/server-bron.js')).plat()));
  // ── wv2465: bron sepa (één adres: nogbetalen@, precies één xml + één pdf, MsgId in het bestand, 07–23 elke dag, 6 per 24 uur) ──
  const REF = 'SOCEV-20261105-0a1b2c3d';
  const SXML = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">\n  <CstmrCdtTrfInitn>\n    <GrpHdr>\n      <MsgId>' + REF + '</MsgId>\n    </GrpHdr>\n  </CstmrCdtTrfInitn>\n</Document>\n');
  const sp = (x) => Object.assign({ secret: NIEUW, bron: 'sepa', modus: 'versturen', ref: REF, aan: 'nogbetalen@huisartsentolgaarde.nl', onderwerp: 'SEPA-batch Tolgaarde ' + REF + ' — 2 betalingen, € 1.234,56', bericht: 'Hallo,\n\nHierbij ...', van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  const twee = [{ naam: 'SEPA Tolgaarde 2026-11-05 0a1b2c3d.xml', bytes: SXML }, { naam: 'Specificatie SEPA Tolgaarde 2026-11-05 0a1b2c3d.pdf', bytes: PDF }];
  const DO = Date.parse('2026-11-05T12:30:00Z'), ZA = Date.parse('2026-11-07T20:30:00Z');
  let sdS = {};
  r = await draai(sp(), twee, { nu: DO, sd: sdS });
  toets('sepa + eigen geheim + nogbetalen@ + xml en pdf → in orde, pad pot (verzendtak), twee bijlagen, xml als application/xml', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 2 && r.json.toets.props === 'bijlage_0,bijlage_1' && r.binary.bijlage_0.mimeType === 'application/xml' && r.binary.bijlage_1.mimeType === 'application/pdf' && r.json.aan === 'nogbetalen@huisartsentolgaarde.nl' && r.json.ref === REF, r.json.toets);
  toets('sepa: geslaagde toets telt mee voor het plafond', Array.isArray(sdS.sepa) && sdS.sepa.length === 1, sdS);
  r = await draai(sp(), twee, { nu: ZA });
  toets('sepa op zaterdagavond 21:30 → in orde (elke dag 07–23)', r.json.toets.fout === null, r.json.toets);
  for (const [nu, wat] of [['2026-11-05T05:59:00Z', 'do 06:59'], ['2026-11-05T22:00:00Z', 'do 23:00'], ['2026-07-05T21:00:00Z', 'zomer 23:00']]) {
    r = await draai(sp(), twee, { nu: Date.parse(nu) });
    toets('sepa buiten 07–23 (' + wat + ') → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  }
  for (const aan of ['facturen@huisartsentolgaarde.nl', 'a.schaap@actasynergia.nl', 'd.schaap+facturentest@gmail.com', 'nogbetalen@huisartsentolgaarde.nl.example']) {
    r = await draai(sp({ aan }), twee, { nu: DO });
    toets('sepa: ander adres (' + aan + ') → 403 witte_lijst', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst' && !r.binary, r.json.toets);
  }
  r = await draai(sp({ aan: 'nogbetalen@huisartsentolgaarde.nl, iemand@anders.example' }), twee, { nu: DO });
  toets('sepa: twee adressen → 400', r.json.toets.status === 400 && r.json.toets.code === 'aan', r.json.toets);
  r = await draai(sp({ cc: 'nogbetalen@huisartsentolgaarde.nl' }), twee, { nu: DO });
  toets('sepa: cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(sp({ secret: OUD }), twee, { nu: DO });
  toets('sepa met het oude geheim → 401', r.json.toets.status === 401 && r.json.toets.code === 'secret', r.json.toets);
  r = await draai(sp({ modus: 'concept' }), twee, { nu: DO });
  toets('sepa met modus concept → geweigerd, geen pad pot', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  r = await draai(sp({ van: 'iemand@anders.example' }), twee, { nu: DO });
  toets('sepa: andere afzender → 400', r.json.toets.status === 400 && r.json.toets.code === 'van', r.json.toets);
  r = await draai(sp({ ref: 'POT12' }), twee, { nu: DO });
  toets('sepa: ref geen MsgId → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(sp({ onderwerp: 'SEPA-batch Groenhouten ' + REF }), twee, { nu: DO });
  toets('sepa: onderwerp niet "SEPA-batch Tolgaarde <ref>" → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(sp(), [twee[0]], { nu: DO });
  toets('sepa: alleen de xml → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp(), [twee[1], { naam: 'tweede.pdf', bytes: PDF }], { nu: DO });
  toets('sepa: twee pdf\'s → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp(), [twee[0], { naam: 'x.940', bytes: Buffer.from(':20:') }], { nu: DO });
  toets('sepa: MT940 in plaats van pdf → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp({ ref: 'SOCEV-20261105-ffffffff', onderwerp: 'SEPA-batch Tolgaarde SOCEV-20261105-ffffffff' }), twee, { nu: DO });
  toets('sepa: MsgId in het bestand ≠ ref → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp(), [{ naam: 'x.xml', bytes: Buffer.from('<a/>') }, twee[1]], { nu: DO });
  toets('sepa: xml zonder pain.001 → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp(), [{ naam: 'groot.xml', bytes: Buffer.concat([SXML, Buffer.alloc(1100 * 1024)]) }, twee[1]], { nu: DO });
  toets('sepa: xml groter dan 1 MB → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(sp(), twee, { nu: DO, sd: { sepa: Array.from({ length: 6 }, () => DO - 1000) } });
  toets('sepa: plafond 6 per 24 uur → 429', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(sp(), twee, { nu: DO, code: code.replace('const VERSTUREN_SEPA = true;', 'const VERSTUREN_SEPA = false;') });
  toets('sepa: VERSTUREN_SEPA uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  r = await draai(pot({ aan: 'nogbetalen@huisartsentolgaarde.nl' }), een);
  toets('pot kan niet naar nogbetalen@ (lijsten per bron)', r.json.toets.status === 403, r.json.toets);
  r = await draai(bs({ aan: 'nogbetalen@huisartsentolgaarde.nl' }), bsPdf);
  toets('boekstuk kan niet naar nogbetalen@', r.json.toets.status === 403, r.json.toets);
  r = await draai({ secret: OUD, modus: 'concept', aan: 'nogbetalen@huisartsentolgaarde.nl', token: 'FV0123456789abcdef', onderwerp: 'x [ref FV0123456789abcdef]', bericht: 'b' }, twee);
  toets('facturen kan niet naar nogbetalen@', r.json.toets.status === 403, r.json.toets);
  r = await draai(pot(), een);
  toets('pot ongewijzigd na bron sepa', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1, r.json.toets);
  // ── wv2480: bron facturen + versturen (direct naar de boekhouding) en bron facturen_proef ──
  const fd = (x) => Object.assign({ secret: NIEUW, bron: 'facturen', modus: 'versturen', aan: '453248tt@inkoop.exactonline.nl', token: 'FV0123456789abcdef',
    onderwerp: 'Inkoopfactuur Tolgaarde — X 12 [ref FV0123456789abcdef]', bericht: 'Kenmerk FV0123456789abcdef' }, x);
  const DI = Date.parse('2026-11-05T14:00:00Z');
  let sdD = {};
  r = await draai(fd(), een, { nu: DI, sd: sdD });
  toets('direct: eigen geheim + boekhoudadres → in orde, pad pot, afzender vast, bron facturen', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.van === '"David Schaap" <dokterschaap@gmail.com>' && r.json.bron === 'facturen' && r.json.token === 'FV0123456789abcdef', r.json);
  toets('direct: de toets telt mee in de dagteller (niet in de pot-teller)', sdD.direct.length === 1 && !(sdD.pot || []).length, sdD);
  r = await draai(fd({ aan: 'a.schaap@actasynergia.nl' }), [{ naam: 'f.xml', bytes: Buffer.from('<Invoice/>') }], { nu: DI });
  toets('direct: Acta Synergia + xml → in orde', r.json.toets.fout === null && r.binary.bijlage_0.mimeType === 'application/xml', r.json.toets);
  r = await draai(fd({ aan: 'd.schaap+facturentest@gmail.com' }), een, { nu: DI });
  toets('direct: niet naar de testalias → 403 witte_lijst', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  for (const aan of ['facturen@huisartsentolgaarde.nl', 'nogbetalen@huisartsentolgaarde.nl', 'leverancier@voorbeeld.nl']) {
    r = await draai(fd({ aan }), een, { nu: DI });
    toets('direct: ' + aan + ' → 403', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  }
  r = await draai(fd({ secret: OUD }), een, { nu: DI });
  toets('direct met het oude geheim → 401', r.json.toets.status === 401 && r.json.toets.code === 'secret' && !r.binary, r.json.toets);
  r = await draai(fd({ van: 'iemand@x.nl' }), een, { nu: DI });
  toets('direct: eigen afzender meesturen → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(fd({ cc: '61j3j624@inkoop.exactonline.nl' }), een, { nu: DI });
  toets('direct: cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(fd(), [{ naam: 'afschrift.940', bytes: Buffer.from(':20:x') }], { nu: DI });
  toets('direct: MT940 → 400 (alleen pdf en xml)', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(fd({ onderwerp: 'x [ref FV0000000000000000]' }), een, { nu: DI });
  toets('direct: token past niet bij het onderwerp → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(fd(), een, { nu: DI, sd: { direct: Array.from({ length: 15 }, () => DI - 3600000) } });
  toets('direct: 16e op dezelfde Amsterdamse dag → 409 direct_plafond', r.json.toets.status === 409 && r.json.toets.code === 'direct_plafond' && !r.binary, r.json.toets);
  r = await draai(fd(), een, { nu: Date.parse('2026-11-05T23:30:00Z'), sd: { direct: Array.from({ length: 15 }, () => Date.parse('2026-11-05T22:30:00Z')) } });
  toets('direct: na middernacht Amsterdam telt de nieuwe dag (15 van gisteren tellen niet)', r.json.toets.fout === null, r.json.toets);
  r = await draai(fd(), een, { nu: DI, sd: { pot: Array.from({ length: 24 }, () => DI - 1000), gemaakt: Array.from({ length: 30 }, () => DI - 1000) } });
  toets('direct: pot- en conceptplafond raken direct niet', r.json.toets.fout === null, r.json.toets);
  r = await draai(fd(), een, { nu: DI, code: code.replace('const VERSTUREN_FACTUREN = true;', 'const VERSTUREN_FACTUREN = false;') });
  toets('direct: VERSTUREN_FACTUREN uit → 403 versturen_uit', r.json.toets.status === 403 && r.json.toets.code === 'versturen_uit', r.json.toets);
  r = await draai(fd({ modus: 'concept', secret: OUD, aan: 'd.schaap+facturentest@gmail.com' }), een, { nu: DI });
  toets('concept naar de testalias blijft kunnen (oud geheim), pad facturen', r.json.toets.fout === null && r.json.toets.pad === 'facturen' && r.json.van === '', r.json.toets);
  r = await draai(fd({ modus: 'concept' }), een, { nu: DI });
  toets('eigen geheim + concept → 403 (geheim opent alleen versturen)', r.json.toets.status === 403 && r.json.toets.code === 'secret', r.json.toets);
  const pr = (x) => fd(Object.assign({ bron: 'facturen_proef', aan: 'd.schaap+facturentest@gmail.com' }, x));
  let sdP = {};
  r = await draai(pr(), een, { nu: DI, sd: sdP });
  toets('proef: testalias → in orde, pad pot, eigen teller', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.bron === 'facturen_proef' && sdP.proef.length === 1 && !(sdP.direct || []).length, r.json.toets);
  r = await draai(pr({ aan: '453248tt@inkoop.exactonline.nl' }), een, { nu: DI });
  toets('proef: echt boekhoudadres → 403', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(pr({ modus: 'concept', secret: OUD }), een, { nu: DI });
  toets('proef: concept → 400', r.json.toets.status === 400 && r.json.toets.code === 'modus', r.json.toets);
  r = await draai(pr({ secret: OUD }), een, { nu: DI });
  toets('proef: oud geheim → 401', r.json.toets.status === 401, r.json.toets);
  r = await draai(pr(), een, { nu: DI, sd: { proef: [DI - 1, DI - 2, DI - 3] } });
  toets('proef: 4e op een dag → 409', r.json.toets.status === 409 && r.json.toets.code === 'direct_plafond', r.json.toets);
  r = await draai(pot(), een);
  toets('pot ongewijzigd na direct', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.bron === 'pot', r.json.toets);
  // Tel verstuurd: direct telt niet in het gedeelde pot-plafond
  const tel = fs.readFileSync('tools/n8n/facturen-verzender-tel-verstuurd.js', 'utf8');
  const telDraai = (bron) => { const sd = { pot: [] }; const f = new Function('$', '$input', '$getWorkflowStaticData', tel);
    const u = f((n) => ({ first: () => ({ json: n === 'Toetsen' ? { bron, toets: { aantal: 1 }, ref: '', token: 'FV0123456789abcdef' } : { id: 'concept1' } }) }), { first: () => ({ json: { id: 'm1', threadId: 't1', labelIds: ['SENT'] } }) }, () => sd);
    return { sd, u: u[0].json }; };
  let tv = telDraai('facturen');
  toets('Tel verstuurd: facturen telt niet in sd.pot; antwoord met message_id en token', tv.sd.pot.length === 0 && tv.u.ok === true && tv.u.modus === 'versturen' && tv.u.message_id === 'm1' && tv.u.token === 'FV0123456789abcdef', tv);
  tv = telDraai('pot');
  toets('Tel verstuurd: pot telt wel', tv.sd.pot.length === 1, tv.sd);
  tv = telDraai('nogbetalen');
  toets('Tel verstuurd: nogbetalen telt niet in sd.pot (eigen dagteller; Fable-review verzenden 9)', tv.sd.pot.length === 0 && tv.u.ok === true, tv.sd);
  // ── wv3369: bron nogbetalen (één adres: nogbetalen@, 0 of 1 bijlage pdf/xml, kenmerk NB + 16 hex in het bericht, 07–23 elke dag, 30 per Amsterdamse dag) ──
  const NB = 'NB0123456789abcdef';
  const nbB = (x) => Object.assign({ secret: NIEUW, bron: 'nogbetalen', modus: 'versturen', ref: NB, aan: 'nogbetalen@huisartsentolgaarde.nl', onderwerp: 'NOG BETALEN - Groenhouten - Voorbeeld BV € 412,80 - uiterlijk 3-12',
    bericht: 'Voorbeeld BV\n€ 412,80\n\nFactuur in de bijlage. Kenmerk ' + NB, van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  const fpdf = [{ naam: 'Voorbeeld factuur.pdf', bytes: PDF }];
  let sdN = { pot: Array.from({ length: 24 }, () => DO - 1000) };   // gedeeld pot-plafond vol: raakt nogbetalen niet
  r = await draai(nbB(), fpdf, { nu: DO, sd: sdN });
  toets('nogbetalen + eigen geheim + nogbetalen@ + één pdf → in orde, pad pot, ook als het gedeelde pot-plafond vol is', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1 && r.json.aan === 'nogbetalen@huisartsentolgaarde.nl' && r.json.ref === NB && r.json.van === '"David Schaap" <dokterschaap@gmail.com>', r.json.toets);
  toets('nogbetalen: telt in de eigen dagteller, niet in sd.pot', sdN.nogbetalen.length === 1 && sdN.pot.length === 24, sdN);
  r = await draai(nbB({ onderwerp: 'NOG BETALEN - LET OP - x' }), [], { nu: DO });
  toets('nogbetalen zonder bijlage (patiëntkenmerk) → in orde, geen props', r.json.toets.fout === null && r.json.toets.aantal === 0 && r.json.toets.props === '', r.json.toets);
  r = await draai(nbB({ onderwerp: 'PROEF - NOG BETALEN - Groenhouten - x' }), fpdf, { nu: DO });
  toets('nogbetalen: onderwerp "PROEF - NOG BETALEN - …" → in orde', r.json.toets.fout === null, r.json.toets);
  r = await draai(nbB(), fpdf, { nu: ZA });
  toets('nogbetalen op zaterdagavond 21:30 → in orde (elke dag 07–23)', r.json.toets.fout === null, r.json.toets);
  for (const [wat, t] of [['06:59', Date.parse('2026-11-05T05:59:00Z')], ['23:00', Date.parse('2026-11-05T22:00:00Z')]]) {
    r = await draai(nbB(), fpdf, { nu: t });
    toets('nogbetalen buiten 07–23 (' + wat + ') → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  }
  for (const aan of ['facturen@huisartsentolgaarde.nl', 'd.schaap+facturentest@gmail.com', 'nogbetalen@huisartsentolgaarde.nl.voorbeeld.invalid', 'a.schaap@actasynergia.nl']) {
    r = await draai(nbB({ aan }), fpdf, { nu: DO });
    toets('nogbetalen: ander adres (' + aan + ') → 403 witte_lijst', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst' && !r.binary, r.json.toets);
  }
  r = await draai(nbB({ aan: 'nogbetalen@huisartsentolgaarde.nl, nogbetalen@huisartsentolgaarde.nl' }), fpdf, { nu: DO });
  toets('nogbetalen: twee adressen → 400', r.json.toets.status === 400 && r.json.toets.code === 'aan', r.json.toets);
  for (const k of ['cc', 'bcc', 'thread_id', 'antwoord_aan', 'token']) {
    r = await draai(nbB({ [k]: k === 'token' ? 'FV0123456789abcdef' : 'iemand@voorbeeld.invalid' }), fpdf, { nu: DO });
    toets('nogbetalen: ' + k + ' → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld' && !r.binary, r.json.toets);
  }
  r = await draai(nbB({ secret: OUD }), fpdf, { nu: DO });
  toets('nogbetalen met het oude geheim → 401', r.json.toets.status === 401 && r.json.toets.code === 'secret', r.json.toets);
  r = await draai(nbB({ modus: 'concept' }), fpdf, { nu: DO });
  toets('nogbetalen met modus concept → geweigerd, geen pad pot', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  r = await draai(nbB({ van: 'iemand@voorbeeld.invalid' }), fpdf, { nu: DO });
  toets('nogbetalen: andere afzender → 400', r.json.toets.status === 400 && r.json.toets.code === 'van', r.json.toets);
  r = await draai(nbB({ ref: 'NB0123' }), fpdf, { nu: DO });
  toets('nogbetalen: ongeldige ref → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(nbB({ onderwerp: 'Betaalverzoek x' }), fpdf, { nu: DO });
  toets('nogbetalen: onderwerp zonder "NOG BETALEN - " → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(nbB({ onderwerp: 'NOG BETALEN - x\nBcc: y' }), fpdf, { nu: DO });
  toets('nogbetalen: onderwerp met regeleinde → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(nbB({ bericht: 'Kenmerk NB0000000000000000' }), fpdf, { nu: DO });
  toets('nogbetalen: bericht noemt het kenmerk niet → 400', r.json.toets.status === 400 && r.json.toets.code === 'bericht', r.json.toets);
  r = await draai(nbB(), [fpdf[0], { naam: 'tweede.pdf', bytes: PDF }], { nu: DO });
  toets('nogbetalen: twee bijlagen → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(nbB(), [{ naam: 'x.940', bytes: Buffer.from(':20:') }], { nu: DO });
  toets('nogbetalen: MT940 → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(nbB(), [{ naam: 'x.pdf', bytes: Buffer.from('MZ..') }], { nu: DO });
  toets('nogbetalen: .pdf zonder %PDF → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(nbB(), fpdf, { nu: DO, sd: { nogbetalen: Array.from({ length: 30 }, () => DO - 1000) } });
  toets('nogbetalen: plafond 30 per Amsterdamse dag → 429', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(nbB(), fpdf, { nu: DO, sd: { nogbetalen: Array.from({ length: 30 }, () => DO - 14 * 3600000) } });
  toets('nogbetalen: 30 van gisteren tellen vandaag niet → in orde', r.json.toets.fout === null, r.json.toets);
  r = await draai(nbB(), fpdf, { nu: DO, code: code.replace('const VERSTUREN_NOGBETALEN = true;', 'const VERSTUREN_NOGBETALEN = false;') });
  toets('nogbetalen: VERSTUREN_NOGBETALEN uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  // proef: alleen de testalias, eigen teller van 3 per dag
  r = await draai(nbB({ bron: 'nogbetalen_proef', aan: 'd.schaap+facturentest@gmail.com', onderwerp: 'PROEF - NOG BETALEN - x' }), fpdf, { nu: DO });
  toets('nogbetalen_proef naar de testalias → in orde, pad pot', r.json.toets.fout === null && r.json.toets.pad === 'pot', r.json.toets);
  r = await draai(nbB({ bron: 'nogbetalen_proef' }), fpdf, { nu: DO });
  toets('nogbetalen_proef naar nogbetalen@ → 403 (alleen de testalias)', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(nbB({ bron: 'nogbetalen_proef', aan: 'd.schaap+facturentest@gmail.com' }), fpdf, { nu: DO, sd: { nbproef: [DO - 1, DO - 2, DO - 3] } });
  toets('nogbetalen_proef: 4e op een dag → 429', r.json.toets.status === 429, r.json.toets);
  r = await draai(nbB({ bron: 'sepa' }), fpdf, { nu: DO });
  toets('bron sepa met een nogbetalen-verzoek → geweigerd (sepa blijft streng)', r.json.toets.fout !== null, r.json.toets);
  // ── wv3455: bron nogbetalen_herinnering (alleen nogbetalen@, geen bijlage, ref NH, werkdag 08–17, 5 per Amsterdamse dag, eigen teller) ──
  const NH = 'NH0123456789abcdef';
  const nhB = (x) => Object.assign({ secret: NIEUW, bron: 'nogbetalen_herinnering', modus: 'versturen', ref: NH, aan: 'nogbetalen@huisartsentolgaarde.nl',
    onderwerp: 'NOG NIET BETAALD GEZIEN - Tolgaarde - 2 facturen', bericht: 'Nog niet betaald gezien op de bank:\n\n- Voorbeeld BV € 412,80\n\nKenmerk ' + NH,
    van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  r = await draai(nhB(), [], { nu: DO });
  toets('herinnering: in orde (do 13:30), pad pot, 0 bijlagen', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 0 && r.json.aan === 'nogbetalen@huisartsentolgaarde.nl', r.json.toets);
  r = await draai(nhB(), fpdf, { nu: DO });
  toets('herinnering met een bijlage → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(nhB({ aan: 'd.schaap+facturentest@gmail.com' }), [], { nu: DO });
  toets('herinnering naar de testalias → 403 (alleen nogbetalen@)', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(nhB({ aan: 'nogbetalen@huisartsentolgaarde.nl, iemand@voorbeeld.invalid' }), [], { nu: DO });
  toets('herinnering met twee adressen → geweigerd', r.json.toets.fout !== null, r.json.toets);
  r = await draai(nhB({ cc: 'iemand@voorbeeld.invalid' }), [], { nu: DO });
  toets('herinnering met cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(nhB({ ref: NB }), [], { nu: DO });
  toets('herinnering met een NB-kenmerk → 400 ref', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(nhB({ onderwerp: 'NOG BETALEN - Tolgaarde - x' }), [], { nu: DO });
  toets('herinnering met het onderwerp van een betaalverzoek → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(nbB({ ref: NB, onderwerp: 'NOG NIET BETAALD GEZIEN - Tolgaarde - 1 factuur' }), fpdf, { nu: DO });
  toets('bron nogbetalen met het onderwerp van een herinnering → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(nhB({ bericht: 'zonder kenmerk' }), [], { nu: DO });
  toets('herinnering zonder kenmerk in het bericht → 400', r.json.toets.status === 400 && r.json.toets.code === 'bericht', r.json.toets);
  r = await draai(nhB({ bericht: 'x'.repeat(3001) + ' Kenmerk ' + NH }), [], { nu: DO });
  toets('herinnering: bericht > 3000 → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(nhB(), [], { nu: Date.parse('2026-11-05T16:30:00Z') });
  toets('herinnering do 17:30 → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(nhB(), [], { nu: Date.parse('2026-11-05T06:30:00Z') });
  toets('herinnering do 07:30 → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(nhB(), [], { nu: Date.parse('2026-11-05T07:05:00Z') });
  toets('herinnering do 08:05 → in orde', r.json.toets.fout === null, r.json.toets);
  r = await draai(nhB(), [], { nu: ZA });
  toets('herinnering op zaterdag → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(nhB(), [], { nu: Date.parse('2026-12-25T10:00:00Z') });
  toets('herinnering op eerste kerstdag → 409 buiten_venster', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(nhB(), [], { nu: DO, sd: { nbherinnering: Array.from({ length: 5 }, () => DO - 1000) } });
  toets('herinnering: plafond 5 per Amsterdamse dag → 429', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(nhB(), [], { nu: DO, sd: { nbherinnering: Array.from({ length: 5 }, () => DO - 14 * 3600000), nogbetalen: Array.from({ length: 30 }, () => DO - 1000) } });
  toets('herinnering: 5 van gisteren en een vol betaalverzoek-plafond tellen niet → in orde', r.json.toets.fout === null, r.json.toets);
  r = await draai(nbB(), fpdf, { nu: DO, sd: { nbherinnering: Array.from({ length: 5 }, () => DO - 1000) } });
  toets('vol herinnering-plafond raakt het betaalverzoek niet', r.json.toets.fout === null, r.json.toets);
  r = await draai(nhB(), [], { nu: DO, code: code.replace('const VERSTUREN_NB_HERINNERING = true;', 'const VERSTUREN_NB_HERINNERING = false;') });
  toets('herinnering: VERSTUREN_NB_HERINNERING uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  r = await draai(nbB(), fpdf, { nu: DO, code: code.replace('const VERSTUREN_NB_HERINNERING = true;', 'const VERSTUREN_NB_HERINNERING = false;') });
  toets('betaalverzoek ongewijzigd als de herinnering uit staat', r.json.toets.fout === null, r.json.toets);
  r = await draai(nhB({ secret: OUD }), [], { nu: DO });
  toets('herinnering met het oude geheim → 401', r.json.toets.status === 401, r.json.toets);
  r = await draai(nhB({ modus: 'concept' }), [], { nu: DO });
  toets('herinnering als concept → geweigerd', r.json.toets.fout !== null, r.json.toets);
  // proef van de herinnering: bron nogbetalen_proef met een NH-kenmerk, alleen de testalias, werkdag 08–17, geen bijlage
  r = await draai(nhB({ bron: 'nogbetalen_proef', aan: 'd.schaap+facturentest@gmail.com', onderwerp: 'PROEF - NOG NIET BETAALD GEZIEN - Tolgaarde - 2 facturen' }), [], { nu: DO });
  toets('proef herinnering naar de testalias → in orde', r.json.toets.fout === null && r.json.toets.pad === 'pot', r.json.toets);
  r = await draai(nhB({ bron: 'nogbetalen_proef', onderwerp: 'PROEF - NOG NIET BETAALD GEZIEN - Tolgaarde - 2 facturen' }), [], { nu: DO });
  toets('proef herinnering naar nogbetalen@ → 403', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst', r.json.toets);
  r = await draai(nhB({ bron: 'nogbetalen_proef', aan: 'd.schaap+facturentest@gmail.com', onderwerp: 'PROEF - NOG NIET BETAALD GEZIEN - x' }), fpdf, { nu: DO });
  toets('proef herinnering met bijlage → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  const telNh = fs.readFileSync('tools/n8n/facturen-verzender-tel-verstuurd.js', 'utf8');
  toets('Tel verstuurd telt de herinnering niet in het pot-plafond', /'nogbetalen_herinnering'(, 'huur')?\]\.includes\(t\.bron\)\) sd\.pot\.push/.test(telNh));
  // ── wv5035: bron verlof (A4 naar Cynthia: één adres, alleen de 1e van de maand vanaf 2027, één per maand, precies één bladzijde) ──
  const V1 = Date.parse('2027-01-01T08:00:00Z'), VL_AAN = 'praktijkmanager@huisartsentolgaarde.nl';
  const vl = (x) => Object.assign({ secret: NIEUW, bron: 'verlof', modus: 'versturen', ref: 'VERLOF202701', aan: VL_AAN, onderwerp: 'Verlofoverzicht Tolgaarde per 1 januari 2027', bericht: 'Hoi lief,\n\nHierbij ...', van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  const vlPdf = [{ naam: 'Verlofoverzicht Tolgaarde per 1-1-2027.pdf', bytes: Buffer.from('%PDF-1.4 /Type /Pages /Type /Page ...') }], sdV = {};
  r = await draai(vl(), vlPdf, { nu: V1, sd: sdV });
  toets('verlof: 1-1-2027 (feestdag) naar Cynthia → in orde, pad pot, één bijlage', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1 && r.json.aan === VL_AAN && r.json.cc === '', r.json.toets);
  r = await draai(vl(), vlPdf, { nu: V1 + 3600000, sd: sdV });
  toets('verlof: tweede keer in dezelfde maand → 429', r.json.toets.status === 429, r.json.toets);
  r = await draai(vl({ ref: 'VERLOF202702', onderwerp: 'Verlofoverzicht Tolgaarde per 1 februari 2027' }), vlPdf, { nu: Date.parse('2027-02-01T08:00:00Z'), sd: sdV });
  toets('verlof: de volgende maand mag weer', r.json.toets.fout === null, r.json.toets);
  for (const [wat, x, o, status, kode] of [
    ['ander adres', { aan: 'iemand@anders.example' }, {}, 403, 'witte_lijst'], ['nogbetalen@', { aan: 'nogbetalen@huisartsentolgaarde.nl' }, {}, 403, 'witte_lijst'], ['twee adressen', { aan: VL_AAN + ', ' + VL_AAN }, {}, 400, 'aan'],
    ['cc', { cc: VL_AAN }, {}, 400, 'veld'], ['bcc', { bcc: VL_AAN }, {}, 400, 'veld'], ['antwoordadres', { antwoord_aan: VL_AAN }, {}, 400, 'veld'], ['andere afzender', { van: 'x@y.example' }, {}, 400, 'van'],
    ['oud geheim', { secret: OUD }, {}, 401, 'secret'], ['ref van een andere maand', { ref: 'VERLOF202702' }, {}, 400, 'ref'], ['ander onderwerp', { onderwerp: 'Verlofoverzicht Tolgaarde per 1 januari 2027 x' }, {}, 400, 'onderwerp'],
    ['bericht te lang', { bericht: 'x'.repeat(1501) }, {}, 400, 'bericht'], ['de 2e van de maand', {}, { nu: V1 + 86400000 }, 409, 'buiten_venster'], ['06:00', {}, { nu: V1 - 3 * 3600000 }, 409, 'buiten_venster'],
    ['1-12-2026', { ref: 'VERLOF202612', onderwerp: 'Verlofoverzicht Tolgaarde per 1 december 2026' }, { nu: Date.parse('2026-12-01T08:00:00Z') }, 409, 'buiten_venster'],
    ['schakelaar uit', {}, { code: code.replace('const VERSTUREN_VERLOF = true;', 'const VERSTUREN_VERLOF = false;') }, 409, 'versturen_uit']]) {
    r = await draai(vl(x), vlPdf, Object.assign({ nu: V1 }, o));
    toets('verlof: ' + wat + ' → ' + status, r.json.toets.status === status && r.json.toets.code === kode && !r.binary, r.json.toets);
  }
  for (const [wat, b] of [['twee bladzijden', [{ naam: 'v.pdf', bytes: Buffer.from('%PDF-1.4 /Type /Page /Type /Page') }]], ['niet te tellen', [{ naam: 'v.pdf', bytes: PDF }]], ['geen PDF', [{ naam: 'v.xml', bytes: Buffer.from('<a/>') }]], ['twee bestanden', vlPdf.concat(vlPdf)], ['geen bestand', []]]) {
    r = await draai(vl(), b, { nu: V1 }); toets('verlof: ' + wat + ' → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen' && !r.binary, r.json.toets);
  }
  r = await draai(vl({ modus: 'concept', secret: OUD }), vlPdf, { nu: V1 });
  toets('verlof als concept → geweigerd', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  // ── wv4466: bron huur (aan RondOm met precies Exact in cc; proef naar de testalias zonder cc; plafond 1/dag en 2/30 d; venster) ──
  const HU_AAN = 'facturen-pcr@rondompodotherapeuten.nl', HU_CC = '453248tt@verkoop.exactonline.nl', HU_TEST = 'd.schaap+facturentest@gmail.com';
  const hu = (x) => Object.assign({ secret: NIEUW, bron: 'huur', modus: 'versturen', ref: 'HUUR2027002', aan: HU_AAN, cc: HU_CC, onderwerp: 'Factuur HUUR2027002 — huur unit 2.18 (dinsdag) februari 2027 — Huisartsenpraktijk Tolgaarde', bericht: 'Beste,\n\nHierbij ...', van: '"David Schaap" <dokterschaap@gmail.com>' }, x);
  const huPdf = [{ naam: 'Tolgaarde - Factuur HUUR2027002.pdf', bytes: PDF }];
  const HMA = Date.parse('2027-02-01T09:30:00Z'), HZA = Date.parse('2027-05-01T09:30:00Z');
  let sdH = {};
  r = await draai(hu(), huPdf, { nu: HMA, sd: sdH });
  toets('huur: RondOm + Exact in cc + eigen geheim → in orde, pad pot, één bijlage', r.json.toets.fout === null && r.json.toets.pad === 'pot' && r.json.toets.aantal === 1 && r.json.aan === HU_AAN && r.json.cc === HU_CC && r.json.ref === 'HUUR2027002', r.json.toets);
  toets('huur: geslaagde toets telt in de eigen teller, niet in het pot-plafond', Array.isArray(sdH.huur) && sdH.huur.length === 1 && !(sdH.pot || []).length, sdH);
  r = await draai(hu(), huPdf, { nu: HMA + 60000, sd: sdH });
  toets('huur: tweede op dezelfde dag → 429 plafond', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(hu(), huPdf, { nu: HMA, sd: { huur: [HMA - 3 * 86400000, HMA - 20 * 86400000] } });
  toets('huur: twee in 30 dagen → 429 plafond', r.json.toets.status === 429 && r.json.toets.code === 'plafond', r.json.toets);
  r = await draai(hu(), huPdf, { nu: HMA, sd: { pot: Array.from({ length: 24 }, () => HMA - 1000) } });
  toets('huur: vol pot-plafond hindert de huur niet', r.json.toets.fout === null, r.json.toets);
  r = await draai(hu({ aan: 'iemand@anders.example' }), huPdf, { nu: HMA });
  toets('huur: vreemd adres → 403 witte_lijst', r.json.toets.status === 403 && r.json.toets.code === 'witte_lijst' && !r.binary, r.json.toets);
  r = await draai(hu({ cc: '' }), huPdf, { nu: HMA });
  toets('huur: RondOm zonder Exact in cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'cc', r.json.toets);
  r = await draai(hu({ cc: HU_CC + ', iemand@anders.example' }), huPdf, { nu: HMA });
  toets('huur: tweede cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'cc', r.json.toets);
  r = await draai(hu({ cc: 'a.schaap@actasynergia.nl' }), huPdf, { nu: HMA });
  toets('huur: ander adres in cc → 400', r.json.toets.status === 400 && r.json.toets.code === 'cc', r.json.toets);
  r = await draai(hu({ aan: HU_AAN + ', ' + HU_TEST }), huPdf, { nu: HMA });
  toets('huur: twee adressen in aan → 400', r.json.toets.status === 400 && r.json.toets.code === 'aan', r.json.toets);
  r = await draai(hu({ aan: HU_TEST, cc: '' }), huPdf, { nu: HZA, sd: {} });
  toets('huur: proef naar de testalias zonder cc, ook op zaterdag → in orde, eigen teller', r.json.toets.fout === null && r.json.cc === '', r.json.toets);
  r = await draai(hu({ aan: HU_TEST }), huPdf, { nu: HMA });
  toets('huur: proef met Exact in cc → 400 (de proef gaat nooit naar Exact)', r.json.toets.status === 400 && r.json.toets.code === 'cc', r.json.toets);
  r = await draai(hu({ aan: HU_TEST, cc: '' }), huPdf, { nu: Date.parse('2027-05-01T21:30:00Z') });
  toets('huur: proef na 23:00 → 409', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  r = await draai(hu({ aan: HU_TEST, cc: '' }), huPdf, { nu: HMA, sd: { huurproef: [HMA - 1000, HMA - 2000, HMA - 3000] } });
  toets('huur: vierde proef op een dag → 429', r.json.toets.status === 429, r.json.toets);
  for (const [nu, wat] of [[HZA, 'zaterdag'], [Date.parse('2027-02-01T11:00:00Z'), 'ma 12:00'], [Date.parse('2027-02-01T07:59:00Z'), 'ma 08:59'], [Date.parse('2027-01-01T09:30:00Z'), 'Nieuwjaar']]) {
    r = await draai(hu(), huPdf, { nu });
    toets('huur naar RondOm buiten het venster (' + wat + ') → 409', r.json.toets.status === 409 && r.json.toets.code === 'buiten_venster', r.json.toets);
  }
  r = await draai(hu({ ref: 'HUUR2027013', onderwerp: 'Factuur HUUR2027013 x' }), huPdf, { nu: HMA });
  toets('huur: ref buiten 001–012 → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(hu({ ref: 'HUUR2028001', onderwerp: 'Factuur HUUR2028001 x' }), huPdf, { nu: HMA });
  toets('huur: ref buiten 2027 → 400', r.json.toets.status === 400 && r.json.toets.code === 'ref', r.json.toets);
  r = await draai(hu({ onderwerp: 'Factuur HUUR2027003 — huur' }), huPdf, { nu: HMA });
  toets('huur: onderwerp met een ander nummer dan ref → 400', r.json.toets.status === 400 && r.json.toets.code === 'onderwerp', r.json.toets);
  r = await draai(hu({ bericht: 'x'.repeat(1501) }), huPdf, { nu: HMA });
  toets('huur: bericht te lang → 400', r.json.toets.status === 400 && r.json.toets.code === 'bericht', r.json.toets);
  r = await draai(hu(), [huPdf[0], { naam: 'b.pdf', bytes: PDF }], { nu: HMA });
  toets('huur: twee bijlagen → 400', r.json.toets.status === 400 && r.json.toets.code === 'bijlagen', r.json.toets);
  r = await draai(hu(), [{ naam: 'x.xml', bytes: Buffer.from('<a/>') }], { nu: HMA });
  toets('huur: geen PDF → 400', r.json.toets.status === 400, r.json.toets);
  r = await draai(hu({ bcc: 'x@y.example' }), huPdf, { nu: HMA });
  toets('huur: bcc → 400', r.json.toets.status === 400 && r.json.toets.code === 'veld', r.json.toets);
  r = await draai(hu({ van: 'iemand@anders.example' }), huPdf, { nu: HMA });
  toets('huur: andere afzender → 400', r.json.toets.status === 400 && r.json.toets.code === 'van', r.json.toets);
  r = await draai(hu({ secret: OUD }), huPdf, { nu: HMA });
  toets('huur met het oude geheim → 401', r.json.toets.status === 401, r.json.toets);
  r = await draai(hu({ modus: 'concept' }), huPdf, { nu: HMA });
  toets('huur als concept → geweigerd, geen pad pot', r.json.toets.fout !== null && r.json.toets.pad !== 'pot', r.json.toets);
  r = await draai(hu(), huPdf, { nu: HMA, code: code.replace('const VERSTUREN_HUUR = true;', 'const VERSTUREN_HUUR = false;') });
  toets('huur: VERSTUREN_HUUR uit → 409', r.json.toets.status === 409 && r.json.toets.code === 'versturen_uit', r.json.toets);
  r = await draai(bs({ cc: HU_CC }), bsPdf);
  toets('boekstuk blijft zonder cc (Exact-adres in cc → 400)', r.json.toets.status === 400, r.json.toets);
  toets('Tel verstuurd telt de huur niet in het pot-plafond', /'nogbetalen_herinnering', 'huur'\]\.includes\(t\.bron\)\) sd\.pot\.push/.test(fs.readFileSync('tools/n8n/facturen-verzender-tel-verstuurd.js', 'utf8')));
  const sj = require(require('path').resolve('test/server-bron.js')).plat();
  const m = /const POT_VZ_TOETSEN_SHA = process\.env\.POT_VZ_TOETSEN_SHA_TOETS \|\| '([0-9a-f]{64})'/.exec(sj);
  toets('POT_VZ_TOETSEN_SHA in server.js = sha256 van dit bestand', m && m[1] === crypto.createHash('sha256').update(code).digest('hex'), m && m[1]);
  const merk = fs.readFileSync('tools/n8n/facturen-verzender-merk.js', 'utf8');
  const mm = /const POT_VZ_MERK_SHA = process\.env\.POT_VZ_MERK_SHA_TOETS \|\| '([0-9a-f]{64})'/.exec(sj);
  toets('POT_VZ_MERK_SHA in server.js = sha256 van de merk-knoop', mm && mm[1] === crypto.createHash('sha256').update(merk).digest('hex'), mm && mm[1]);
  const mf = new Function('$input', merk);
  const mu = mf({ all: () => [{ json: { body: { a: 1 } }, binary: { b0: { fileName: 'x.pdf' } } }] });
  toets('merk-knoop zet verzendgeheim buiten body en houdt de bijlage', mu.length === 1 && mu[0].json.verzendgeheim === true && mu[0].json.body.a === 1 && mu[0].binary.b0.fileName === 'x.pdf');
  toets('server.js kent de sha256 van het verzendgeheim voor de IF-controle', /const POT_VZ_GEHEIM_SHA = '675ccb2c6d979175f015301fb6b6614ccc2952f5f2f7a855a0262fd7b84019c9'/.test(sj));
  console.log(`\n${goed} groen, ${fout} rood`);
  process.exit(fout ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
JS
