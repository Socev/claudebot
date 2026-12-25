'use strict';
// Toets wv5055: code-nu.js (het nieuwe OVIS Code). Verzonnen klussen; geen netwerk. node test/code-nu.test.js
const assert = require('assert'), path = require('path');
const N = require(path.join(__dirname, '..', 'code-nu.js')), C = require(path.join(__dirname, '..', 'code-apps.js'));
let n = 0; const t = (naam, f) => { try { f(); n++; console.log('GROEN ' + naam); } catch (e) { console.log('ROOD  ' + naam + '  ' + e.message.split('\n')[0]); process.exitCode = 1; } };
const nu = Date.parse('2026-12-24T09:00:00Z');
const rij = (id, o) => Object.assign({ id, label: 'machinekamer:mail-proef-' + id, status: 'klaar', samenvatting: 'Proefklus ' + id, job_id: 'j' + id, klaar_op: '2026-12-24T08:00:00Z', bron: null, herkomst: 'david', ouder_id: null, aangemaakt: '2026-12-24T07:00:00Z' }, o);
const rap = (o) => Object.assign({ uitkomst: null, merkzin: null, slot: null, merk: null, open: null, stukken: [], bewaard: true }, o);
const M = (rijen, r, x) => N.maak(Object.assign({ rijen, reg: {}, appVan: C.appVanLabel, rapport: (j) => (r || {})[j] || null, nu, liveMs: Date.parse('2026-12-24T08:30:00Z') }, x));

t('één regel per verzoek per dag, de klus die het meest zegt wint', () => {
  const m = M([rij(1), rij(2, { ouder_id: 1, klaar_op: '2026-12-24T08:10:00Z' }), rij(3, { klaar_op: '2026-12-23T08:00:00Z', ouder_id: 1 })],
    { j1: rap({ uitkomst: 'Je ziet nu een knop vooraan in je mail.', merk: 'probeer' }), j2: rap({ uitkomst: 'De kaart staat klaar in Voor jou voor je.', merk: 'wacht', slot: 'Wacht: zijn kaart' }), j3: rap({ uitkomst: 'Het ontwerp voor de knop is klaar nu.' }) });
  const v = m.veranderd();
  assert.deepStrictEqual(v.map((x) => x.wv), [1, 3]); assert.strictEqual(v[0].zin, 'Je ziet nu een knop vooraan in je mail'); assert.strictEqual(v[0].meer, 1);
});
t('Merkbaar gaat voor de uitkomst', () => assert.strictEqual(M([rij(1)], { j1: rap({ uitkomst: 'De route is gebouwd en uitgerold.', merkzin: 'Vooraan in je mail staat een knop' }) }).veranderd()[0].zin, 'Vooraan in je mail staat een knop'));
t('nakijkwerk, vaste ronde zonder uitkomst en "niets veranderd" zijn geen wijziging', () => {
  assert.strictEqual(M([rij(1, { soort: 'nacontrole' }), rij(2, { samenvatting: 'Controleren of het live staat' }), rij(3, { label: 'machinekamer:leusdocs-fto-2026-12-24' }), rij(4)], { j4: rap({ uitkomst: 'Niets veranderd: het stond al goed zo.' }) }).veranderd().length, 0);
});
t('loopt = de agent draait nog; een rij die achterloopt telt als klaar', () => {
  const r = [rij(1, { status: 'gestart', klaar_op: null, gestart_op: '2026-12-24T08:00:00Z' })];
  assert.strictEqual(M(r, {}, { reg: { j1: { status: 'running' } } }).bezig().length, 1);
  assert.strictEqual(M(r).bezig().length, 0);   // geen agent bekend en al een uur geleden gestart: niet beweren dat hij loopt
  assert.strictEqual(M([Object.assign({}, r[0], { gestart_op: '2026-12-24T08:55:00Z' })]).bezig().length, 1);
  const m = M(r, { j1: rap({ uitkomst: 'De lijst staat nu op je scherm klaar.' }) }, { reg: { j1: { status: 'done', ended: Date.parse('2026-12-24T08:20:00Z') } } });
  assert.strictEqual(m.bezig().length, 0); assert.strictEqual(m.veranderd().length, 1);
});
t('nog niet live alleen zolang er geen nieuwe versie draait; daarna valt "staat nog uit" weg', () => {
  const r = { j1: rap({ merkzin: 'Vooraan staat een knop; staat nog uit', merk: 'wacht', slot: 'Wacht: uitrol' }) };
  assert.strictEqual(M([rij(1)], r, { liveMs: Date.parse('2026-12-24T07:00:00Z') }).veranderd()[0].niet_live, true);
  const v = M([rij(1)], r).veranderd()[0]; assert.strictEqual(v.niet_live, undefined); assert.strictEqual(v.zin, 'Vooraan staat een knop');
});
t('gewone taal: geen klusnummers, commits, paden of besluitnummers', () => {
  const z = N.gewoon('wv4965: de knop (wv4966, besluitenpagina nr 444) staat in `Mail` onder /opt/data/x commit abcdef1 voor David', 200);
  assert.ok(!/wv|444|\/opt|abcdef|David|`/.test(z), z);
});
t('een versienummer breekt de eerste zin niet af', () => assert.strictEqual(N.eersteZin('Tabula 0.18.0 is er en opent sneller. Daarna meer.'), 'Tabula 0.18.0 is er en opent sneller'));
t('knop: alleen https, een plek in de app of een bekende App; nooit javascript of inloggegevens', () => {
  const mods = [{ id: 'vastgoed', naam: 'Vastgoed' }];
  assert.deepStrictEqual(N.openUit('Apps › Vastgoed › Waarde', '', mods), { tekst: 'Open Vastgoed', link: '/?app=vastgoed' });
  assert.deepStrictEqual(N.openUit('https://ovis.tolgaarde.nl/companion/.', '', mods), { tekst: 'Open ovis.tolgaarde.nl', link: 'https://ovis.tolgaarde.nl/companion/' });
  assert.strictEqual(N.openUit('https://u:p@x.nl/', '', mods), null); assert.strictEqual(N.openUit('javascript:alert(1)', '', mods), null); assert.strictEqual(N.openUit('Apps › Bestaatniet', '', mods), null);
});
const ber = [{ t: Date.parse('2026-12-24T06:58:00Z'), soort: 'bericht', tekst: 'De Mail-app mag weg, die verwart alleen maar en ik werk er nooit in eigenlijk. Werk dat concept verder uit, maak er desnoods een takenlint van.' },
  { t: Date.parse('2026-12-17T16:50:00Z'), soort: 'knop', tekst: '✓ Ja — op de vraag: Zal ik Shopper de spullen laten zoeken, met prijs?' }];
const W = N.maakWoorden({ berichten: ber, besluitVraag: (x) => (x === 5 ? 'Wil je een knop in Mail?' : null) });
t('zijn woorden: het hele bericht, vanaf de zin die de bron aanhaalt', () => {
  const w = W('David app 24-12 07:53 "Werk dat concept verder uit, maak er desnoods een takenlint van"', '2026-12-24T07:00:00Z', 'takenlint');
  assert.strictEqual(w.soort, 'vraag'); assert.ok(w.tekst.startsWith('… Werk dat concept verder uit'), w.tekst);
});
t('zijn woorden: een knopdruk op dezelfde minuut over iets anders telt niet', () => {
  assert.strictEqual(W('David app-knop 17-12 17:50 Ja c47de1d1', '2026-12-17T17:00:00Z', 'Socev kan zeggen hoe vaak Spoed bezocht is'), null);
  assert.strictEqual(W('David app-knop 17-12 17:50 Ja c47de1d1', '2026-12-17T17:00:00Z', 'Shopper zoekt de spullen').soort, 'ja');
});
t('zijn woorden: een Ja op de besluitenpagina geeft de vraag', () => assert.deepStrictEqual(W('David 25-11 22:10: besluitenpagina nr 5', null, ''), { soort: 'ja', tekst: 'Wil je een knop in Mail?', op: null }));
t('klus: Socev begon zelf is alleen waar bij herkomst eigen; anders zwijgen we', () => {
  const k = (h) => M([rij(1, { herkomst: h })]).klus(1, { woorden: () => null, kaarten: {} }).waarom.soort;
  assert.strictEqual(k('eigen'), 'zelf'); assert.strictEqual(k('david'), 'onbekend');
});
t('klus: de kaart hangt aan zijn stap en een onbekende klus is null', () => {
  const m = M([rij(1), rij(2, { ouder_id: 1, status: 'geblokkeerd', geblokkeerd_door: 'David: Ja', klaar_op: null })]);
  const k = m.klus(2, { woorden: () => null, kaarten: { 2: 77 } });
  assert.strictEqual(k.stappen.find((s) => s.wv === 2).kaart, 77); assert.strictEqual(m.klus(99, { woorden: () => null, kaarten: {} }), null);
});
t('wv5061: op de klus-pagina staat de zin heel, in de lijst kort; zijn woorden worden niet afgekapt; een vaste ronde zegt dat', () => {
  const lang = 'Je ziet nu ' + 'een heel lange zin over wat er veranderde '.repeat(6).trim();
  const m = M([rij(1), rij(3, { label: 'machinekamer:mail-ronde-2026-12-24', status: 'open', klaar_op: null })], { j1: rap({ uitkomst: lang + '.' }) }), k = m.klus(1, { woorden: () => null, kaarten: {} });
  assert.ok(m.veranderd()[0].zin.length <= 150); assert.strictEqual(k.titel, lang); assert.strictEqual(k.stappen[0].zin, lang);
  assert.strictEqual(m.klus(3, { woorden: () => null, kaarten: {} }).waarom.soort, 'vast');
  const veel = 'Maak het scherm rustiger en ' + 'zet alles op één plek zodat ik het zie '.repeat(40).trim();
  const w = N.maakWoorden({ berichten: [{ t: Date.parse('2026-12-24T06:58:00Z'), soort: 'bericht', tekst: veel }] })('David app 24-12 07:58 "Maak het scherm rustiger"', '2026-12-24T07:00:00Z', 'scherm');
  assert.strictEqual(w.tekst, veel);
});
t('demo: een html-demo in de stukken is de knop', () => assert.deepStrictEqual(M([rij(1)], { j1: rap({ uitkomst: 'De demo van het lint is klaar voor je.', stukken: [{ n: 2, naam: 'Lint - demo.html' }] }) }).veranderd()[0].open, { tekst: 'Open de demo', link: '/?app=bestanden&bestand=j1/2' }));
t('wv5060: vervoeging en jou na een voorzetsel, geen versiecode', () => {
  const g = (x) => N.gewoon(x, 200);
  assert.strictEqual(g('Stukken die alleen David heeft in de Cijfer-Meester zetten'), 'Stukken die alleen jij hebt in de Cijfer-Meester zetten');
  assert.strictEqual(g('De strateeg is gemeten en David heeft zijn regel'), 'De strateeg is gemeten en je hebt zijn regel');
  assert.strictEqual(g('Zodra David is aangemeld, één regel aan David'), 'Zodra je bent aangemeld, één regel aan jou');
  assert.strictEqual(g('Nu heeft David Davids lijst'), 'Nu heb je je lijst');
  assert.strictEqual(g('Live in Mail (app-versie 3e3ae1b): een knop'), 'Live in Mail: een knop');
});
t('wv5060: een vindplaats is niet zijn woorden', () => assert.strictEqual(W('app 9-11 09:55 (David, Anders bij wv2804) (via wv2825)', '2026-11-09T09:00:00Z', 'Jolanda in Nmbrs'), null));
// ── wv5138: het blok Nieuw ──
t('nieuw: alleen klussen die zelf zeggen wat hij merkt; "nog niets" en een kaart tellen niet', () => {
  const l = M([rij(1), rij(2), rij(3), rij(4), rij(5, { klaar_op: '2026-12-01T08:00:00Z' })], { j1: rap({ uitkomst: 'De knop staat er nu voor je.', merkzin: 'Vooraan in je mail staat een knop', merk: 'niets' }), j2: rap({ uitkomst: 'De route is gebouwd en getoetst nu.' }),
    j3: rap({ uitkomst: 'De opzet is klaar.', merkzin: 'Nu nog niets nieuws; pas na stap 2', merk: 'niets' }), j4: rap({ merkzin: 'In Voor jou staat een kaart met een knop', merk: 'wacht', slot: 'Wacht: zijn kaart' }), j5: rap({ merkzin: 'Lang geleden veranderde er iets groots' }) }).nieuw();
  assert.deepStrictEqual(l.map((x) => [x.wv, x.stand]), [[1, 'nu']]);
});
t('nieuw: klaar maar nog uit tot de nieuwe versie draait; "nog niets" met iets dat klaarligt staat er als uit', () => {
  const r = { j1: rap({ merkzin: 'Vooraan staat een knop', merk: 'wacht', slot: 'Wacht: uitrol' }) };
  assert.strictEqual(M([rij(1)], r, { liveMs: Date.parse('2026-12-24T07:00:00Z') }).nieuw()[0].stand, 'uit');
  assert.strictEqual(M([rij(1)], r).nieuw()[0].stand, 'nu');
  const x = M([rij(1)], { j1: rap({ uitkomst: 'Zoeken stelt je straks één vraag; het is gebouwd en getoetst, maar staat nog uit.', merkzin: 'nog niets, de knop werkt zoals gisteren', merk: 'niets' }) }).nieuw();
  assert.deepStrictEqual([x[0].stand, x[0].zin], ['uit', 'Zoeken stelt je straks één vraag']);
});
t('nieuw: wacht op zijn kaart staat al bij Wacht op jou; na zijn antwoord komt het vervolg', () => {
  const r = { j1: rap({ merkzin: 'Terugdraaien staat klaar', merk: 'wacht', slot: 'Wacht: je kaart in Voor jou' }) }, v = (o) => rij(2, Object.assign({ ouder_id: 1, klaar_op: null, job_id: null }, o));
  assert.strictEqual(M([rij(1), v({ status: 'geblokkeerd', geblokkeerd_door: 'David: Ja' })], r).nieuw().length, 0);
  const g = [rij(1), v({ status: 'geblokkeerd', geblokkeerd_door: 'David: Ja' })]; assert.strictEqual(M(g, r).nieuw({ 2: 7 }).length, 0); assert.strictEqual(M(g, r).nieuw({})[0].stand, 'uit');
  assert.strictEqual(M([rij(1), v({ status: 'open' })], r).nieuw()[0].stand, 'uit');
  assert.strictEqual(M([rij(1), v({ status: 'klaar', job_id: 'j2', klaar_op: '2026-12-24T08:20:00Z' })], r).nieuw()[0].stand, 'nu');
});
t('nieuw: gebouwd en daarna live is één regel, de laatste', () => {
  const l = M([rij(1), rij(2, { klaar_op: '2026-12-24T08:20:00Z' })], { j1: rap({ merkzin: 'Wacht op jou toont alleen wat nog in je inbox staat' }), j2: rap({ merkzin: 'Wacht op jou toont alleen mail uit je inbox, met een kruisje' }) }).nieuw();
  assert.deepStrictEqual(l.map((x) => x.wv), [2]);
});
t('nieuw: waar hij het ziet, zonder adres', () => {
  const w = (slot) => N.waarUit({ merk: 'probeer', slot });
  assert.strictEqual(w('Probeer het: Gmail › de regel boven je inbox, https://mail.google.com/mail/u/0/#inbox'), 'Gmail › de regel boven je inbox');
  assert.strictEqual(w('Probeer het: open een mail in https://mail.google.com'), 'Open een mail in Gmail');
  assert.strictEqual(w('Probeer het: OVIS › Overzicht en Apps, https://app.socev.dev (sluit de app)'), 'Overzicht en Apps (sluit de app)');
  assert.strictEqual(w('Probeer het: https://titration.socev.dev'), 'titration.socev.dev'); assert.strictEqual(w('Probeer het: https://app.socev.dev/?app=pot'), null);
});
t('wat eraan komt: eerst de rij op volgorde, dan op datum', () => assert.deepStrictEqual(M([rij(1, { status: 'open', volgorde: 100 }), rij(2, { status: 'open', volgorde: 3 }), rij(3, { status: 'open', volgorde: 1, niet_voor: '2027-01-04T08:00:00Z' })]).straks().map((x) => x.wv), [2, 1, 3]));
t('gezien: alleen een bekende app en een echte tijd, alleen vooruit, terug mag', () => {
  const fs = require('fs'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cg-')); let uit = null, op = Date.now();
  const S = { OVIS_CODE_DIR: dir, CODE_APPS: C, logError: () => {}, appStuur: (r, c, j) => { uit = [c, j.gezien]; }, appWeiger: (r, c) => { uit = [c]; } }, P = C.pod(S), doe = (d) => { P.appCodeGezien({}, { _app: {} }, null, d); return uit; };
  const t1 = new Date(op - 5000).toISOString(), t0 = new Date(op - 9000).toISOString();
  assert.strictEqual(doe({ app: '../x', op: t1 })[0], 400); assert.strictEqual(doe({ app: 'mail', op: 'morgen' })[0], 400); assert.strictEqual(doe({ app: 'mail', op: new Date(op + 9e6).toISOString() })[0], 400); assert.strictEqual(doe(null)[0], 400);
  assert.deepStrictEqual(doe({ app: 'mail', op: t1 }), [200, { mail: t1 }]); assert.deepStrictEqual(doe({ app: 'mail', op: t0 }), [200, { mail: t1 }]);
  assert.deepStrictEqual(doe({ app: 'mail', op: t0, terug: true }), [200, { mail: t0 }]);
  assert.strictEqual(fs.statSync(path.join(dir, 'nieuw-gezien.json')).mode & 0o777, 0o600); fs.rmSync(dir, { recursive: true });
});
console.log(n + ' groen');
