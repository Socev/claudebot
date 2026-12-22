'use strict';
// Toetsen voor fase 2 van het betaalverzoek naar Cynthia (nogbetalen@, wv3372): de stand op de betaallijst en in Beoordelen ("bij Cynthia
// sinds"), de knop Naar Cynthia / Stuur opnieuw (verse vingerafdruk, nooit na onzeker, nooit dubbel), "Laat Cynthia kiezen" bij betaalwijze
// onbekend (zelf + LET OP incasso, leverancier leert geen betaalwijze), de SEPA-waarschuwing "ligt al bij Cynthia" en het betaalverzoek na
// "Toch zelf betalen" en na "Opnieuw betalen" bij een terugboeking. Alles synthetisch (zaad, bankcode TEST); raakt geen pod, mail of vault.
// Draaien: bash test/facturen-nogbetalen-app.sh
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const D = require(path.join(ROOT, 'facturen-db.js'));
const K = require(path.join(ROOT, 'facturen-kern.js'));
const F = require(path.join(ROOT, 'facturen.js'));
const Z = require(path.join(ROOT, 'test', 'facturen-zaad.js'));

const NU = Date.parse('2026-11-19T12:30:00Z');   // do 19-11 13:30 Amsterdam
const WEG = [];
process.on('exit', () => { for (const d of WEG) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} });

function opzet() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facturen-nb2-'));
  WEG.push(dir);
  const fdb = D.open(path.join(dir, 'db'));
  Z.zaai(fdb, { vandaag: '2026-11-19' });
  const routes = F.maak({ fout: () => {} });
  const eig = F.rolVoor(fdb, { ingang: 'app', wie: 'david (proef)' });
  const t = { dir, fdb, routes, eig, volg: 0, vers: 0 };
  t.call = (methode, rest, d, x) => {
    x = x || {};
    return routes.app(fdb, { methode, pad: '/app/facturen' + (rest ? '/' + rest : ''), d: d || {}, rol: x.rol || eig, primair: true, nu: x.nu || NU,
      versOk: () => x.vers !== false, versVerbruik: () => { t.vers++; }, nogBetalen: x.nogBetalen === undefined ? 'auto' : x.nogBetalen });
  };
  t.n = (sql, ...p) => Number(fdb.db.prepare(sql).get(...p).n);
  t.rij = (factuur) => fdb.db.prepare('SELECT * FROM betaal_verzending WHERE factuur = ? ORDER BY aangemaakt_op DESC, volgnummer DESC LIMIT 1').get(factuur);
  t.rijen = (factuur) => fdb.db.prepare('SELECT * FROM betaal_verzending WHERE factuur = ? ORDER BY aangemaakt_op, volgnummer').all(factuur);
  t.fac = (id) => fdb.db.prepare('SELECT * FROM factuur WHERE id = ?').get(id);
  // praktijkmanager (smalle ingang) voor Tolgaarde
  t.pm = () => { fdb.db.prepare("UPDATE gebruiker SET actief = 1 WHERE rol = 'praktijkmanager'").run(); return F.rolVoor(fdb, { ingang: 'fac', email: 'praktijkmanager@voorbeeld.invalid' }); };
  return t;
}
// Een te beoordelen factuur van een bekende leverancier (IBAN bekend), met een PDF op schijf en de patiëntregel 'geen kenmerk'.
function nieuweFactuur(t, o) {
  o = o || {};
  const ent = o.entiteit || 'tolgaarde';
  const lev = t.fdb.db.prepare("SELECT l.id, l.naam, (SELECT iban FROM leverancier_iban WHERE leverancier = l.id ORDER BY iban LIMIT 1) AS iban FROM leverancier l " +
    "WHERE EXISTS (SELECT 1 FROM leverancier_iban WHERE leverancier = l.id) ORDER BY l.naam LIMIT 1 OFFSET ?").get(o.lev || 0);
  t.volg++;
  const st = D.stukSchrijf(t.fdb, Buffer.from('%PDF-1.4\nnb2-proef ' + t.volg + ' ' + crypto.randomBytes(4).toString('hex') + '\n%%EOF'));
  const did = D.nieuwId(), id = D.nieuwId(), w = new Date(NU - 3600000).toISOString();
  D.voegToe(t.fdb, 'document', { id: did, sha256: st.sha256, naam: 'Voorbeeld factuur ' + t.volg + '.pdf', mime: 'application/pdf', bytes: st.bytes, soort: 'pdf', tekstlaag: 1, aangemaakt_op: w });
  const incl = o.incl || 41280 + t.volg;
  D.voegToe(t.fdb, 'factuur', Object.assign({ id, document: did, soort: 'factuur', leverancier: lev.id, leverancier_naam: lev.naam, nummer: 'NB2-' + String(t.volg).padStart(4, '0'),
    factuurdatum: '2026-11-10', vervaldatum: '2026-12-03', excl: Math.round(incl / 1.21), btw: incl - Math.round(incl / 1.21), incl, valuta: 'EUR', iban: lev.iban, ibans_betaal: [lev.iban],
    betaalwijze: o.betaalwijze || 'zelf', entiteit: ent, status: 'te_beoordelen', aangemaakt_op: w, bijgewerkt_op: w }, o.velden || {}));
  t.fdb.db.prepare("INSERT INTO besluit (factuur, stap, veld, waarde, bron, wie, wanneer) VALUES (?, 'patientkenmerk', 'patientkenmerk', '0', 'regel', 'proef', ?)").run(id, w);
  return { id, lev };
}
function bevestig(t, id, d, x) {
  const f = t.fac(id);
  return t.call('POST', 'bevestig', Object.assign({ id, versie: f.versie }, d || {}), x);
}
// Bevestigd met de schakelaar uit: te_betalen zonder betaalverzoek (zoals de drie facturen van vóór 19-11)
function oudeTeBetalen(t, o) {
  const f = nieuweFactuur(t, o);
  const b = bevestig(t, f.id, {}, { nogBetalen: null });
  assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.equal(b.j.betaalspoor, 'te_betalen');
  assert.equal(t.rij(f.id), undefined);
  return f.id;
}
const betaalRij = (t, id, x) => {
  const r = t.call('GET', 'betalen', null, x);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return { lijst: r.j, rij: r.j.te_betalen.find((x2) => x2.id === id) };
};

// ───────────────────────────── kern ─────────────────────────────

test('kern letOp (wv3372): toch zelf na incasso vervangt de algemene incassoregel; terugboeking; eerder naar Cynthia', () => {
  assert.deepEqual(K.letOp({ incasso: true, toch: 'incasso' }), ['stond eerst op incasso; David koos toch zelf betalen (kijk of hij niet al is geïncasseerd)']);
  assert.deepEqual(K.letOp({ toch: 'teruggeboekt' }), ['een eerdere betaling van deze factuur is door de bank teruggeboekt; kijk het rekeningnummer na']);
  assert.deepEqual(K.letOp({ eerder_cynthia: { op: '2026-11-12T10:00:00Z', zeker: true } }), ['ging al eerder naar Cynthia (12-11)']);
  assert.deepEqual(K.letOp({ eerder_cynthia: { op: null, zeker: false } }), ['ging misschien al eerder naar Cynthia']);
  assert.deepEqual(K.letOp({ waarschuwingen: ['bij_cynthia'] }), [], 'bij_cynthia is alleen een batchwaarschuwing');
});

// ───────────────────────────── stand op de betaallijst ─────────────────────────────

test('betaallijst: stand per factuur (geen / gaat om / bij Cynthia sinds / niet verstuurd) en knop alleen als het kan; uit = geen knop', () => {
  const t = opzet();
  const oud = oudeTeBetalen(t);
  let { lijst, rij } = betaalRij(t, oud);
  assert.deepEqual(lijst.nogbetalen, { aan: true });
  assert.deepEqual(rij.cynthia, { status: 'geen', op: null, reden: null, knop: 'naar', niet: null });
  // schakelaar uit: stand wel, knop niet
  ({ lijst, rij } = betaalRij(t, oud, { nogBetalen: null }));
  assert.deepEqual(lijst.nogbetalen, { aan: false });
  assert.equal(rij.cynthia.knop, null);
  // na Bevestigen met de schakelaar aan: wacht met het tijdstip
  const nw = nieuweFactuur(t).id;
  const b = bevestig(t, nw);
  ({ rij } = betaalRij(t, nw));
  assert.deepEqual([rij.cynthia.status, rij.cynthia.op, rij.cynthia.knop], ['wacht', b.j.opdracht.verstuur_na, null]);
  // verstuurd → bij Cynthia sinds, geen knop
  const v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(nw).id, { nu: NU + 2 * 3600000 });
  assert.equal(v.actie, 'versturen');
  assert.equal(t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'verstuurd', { message_id: 'proef-1', verzonden_op: '2026-11-19T14:31:00Z' }, NU + 2 * 3600000), true);
  ({ rij } = betaalRij(t, nw));
  assert.deepEqual([rij.cynthia.status, rij.cynthia.op, rij.cynthia.knop], ['verstuurd', '2026-11-19T14:31:00Z', null]);
  // de praktijkmanager ziet geen stand (alleen David in zijn app)
  const pm = t.pm();
  const rp = t.call('GET', 'betalen', null, { rol: pm });
  assert.equal(rp.status, 200);
  assert.ok(rp.j.te_betalen.length > 0 && rp.j.te_betalen.every((x) => x.cynthia === undefined) && rp.j.nogbetalen === undefined);
  // Beoordelen (detail) toont dezelfde stand
  const d = t.call('GET', 'factuur/' + nw);
  assert.deepEqual([d.j.nogbetalen.aan, d.j.nogbetalen.stand.status], [true, 'verstuurd']);
});

// ───────────────────────────── knop Naar Cynthia ─────────────────────────────

test('knop Naar Cynthia: verse vingerafdruk, rij knop met verstuur_na = nu, daarna geen tweede; uit/praktijkmanager/Privé/al betaald geweigerd', () => {
  const t = opzet();
  const oud = oudeTeBetalen(t);
  // zonder verse vingerafdruk: 403 vers_nodig, niets gebeurd
  let r = t.call('POST', 'naar-cynthia', { id: oud }, { vers: false });
  assert.equal(r.status, 403);
  assert.equal(r.j.vers_nodig, true);
  assert.equal(t.rij(oud), undefined);
  // schakelaar uit: 409 vóór de vingerafdruk
  const v0 = t.vers;
  r = t.call('POST', 'naar-cynthia', { id: oud }, { nogBetalen: null });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /staat nog uit/);
  assert.equal(t.vers, v0, 'geen vingerafdruk verbruikt');
  // verkeerde versie
  assert.equal(t.call('POST', 'naar-cynthia', { id: oud, versie: t.fac(oud).versie + 5 }).status, 409);
  // goed
  r = t.call('POST', 'naar-cynthia', { id: oud, versie: t.fac(oud).versie });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(t.vers, v0 + 1);
  assert.equal(r.j.opnieuw, false);
  assert.equal(r.j.nogbetalen.status, 'wacht');
  assert.deepEqual([r.j.cynthia.status, r.j.cynthia.knop], ['wacht', null]);
  const rij = t.rij(oud);
  assert.deepEqual([rij.aanleiding, rij.volgnummer, rij.status, rij.verstuur_na, rij.aangemaakt_door], ['knop', 1, 'wacht', new Date(NU).toISOString(), 'david (proef)']);
  assert.equal(t.routes.nogBetalen.open(t.fdb, NU).filter((x) => x.factuur === oud).length, 1, 'meteen aan de beurt');
  // tweede druk: al onderweg
  r = t.call('POST', 'naar-cynthia', { id: oud });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /al onderweg/);
  // verstuurd: al bij Cynthia
  const v = t.routes.nogBetalen.voorbereid(t.fdb, rij.id, { nu: NU + 60000 });
  t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'verstuurd', { message_id: 'proef-2', verzonden_op: new Date(NU + 61000).toISOString() }, NU + 61000);
  r = t.call('POST', 'naar-cynthia', { id: oud });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /ligt al bij Cynthia/);
  // praktijkmanager: nooit
  assert.equal(t.call('POST', 'naar-cynthia', { id: oudeTeBetalen(t) }, { rol: t.pm() }).status, 403);
  // Privé: geen te_betalen-rij voor Cynthia (bevestigd naar het privé-archief; de knop weigert)
  const p = nieuweFactuur(t, { entiteit: 'prive' }).id;
  bevestig(t, p, {}, { nogBetalen: null });
  r = t.call('POST', 'naar-cynthia', { id: p });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.match(r.j.fout, /Privé/);
  // al betaald gezien op de bank
  const bg = oudeTeBetalen(t);
  t.fdb.db.prepare("UPDATE factuur SET betaalspoor = 'betaald_gezien' WHERE id = ?").run(bg);
  r = t.call('POST', 'naar-cynthia', { id: bg });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /al betaald gezien/);
  // onbekende factuur
  assert.equal(t.call('POST', 'naar-cynthia', { id: '0123456789abcdef' }).status, 404);
  assert.equal(t.call('POST', 'naar-cynthia', { id: 'x' }).status, 400);
});

test('Stuur opnieuw: na mislukt een nieuwe rij (volgnummer 2); na onzeker nooit (registerrij); hooguit 9', () => {
  const t = opzet();
  const a = oudeTeBetalen(t);
  assert.equal(t.call('POST', 'naar-cynthia', { id: a }).status, 200);
  let v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(a).id, { nu: NU + 60000 });
  t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'mislukt', { reden: 'de verzender verstuurde niet (403 proef)' }, NU + 61000);
  let { rij } = betaalRij(t, a);
  assert.deepEqual([rij.cynthia.status, rij.cynthia.reden, rij.cynthia.knop], ['mislukt', 'de verzender verstuurde niet (403 proef)', 'opnieuw']);
  const r = t.call('POST', 'naar-cynthia', { id: a }, { nu: NU + 120000 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.opnieuw, true);
  assert.deepEqual(t.rijen(a).map((x) => [x.aanleiding, x.volgnummer, x.status]), [['knop', 1, 'mislukt'], ['knop', 2, 'wacht']]);
  // nu onzeker → geen knop meer, route weigert
  v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(a).id, { nu: NU + 180000 });
  t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'onzeker', { reden: 'geen bevestiging van de verzender (0)' }, NU + 181000);
  ({ rij } = betaalRij(t, a));
  assert.deepEqual([rij.cynthia.status, rij.cynthia.knop], ['onzeker', null]);
  const r2 = t.call('POST', 'naar-cynthia', { id: a }, { nu: NU + 240000 });
  assert.equal(r2.status, 409);
  assert.match(r2.j.fout, /niet zeker/);
  assert.equal(t.rijen(a).length, 2);
  // hooguit 9 knoprijen (CHECK volgnummer)
  const b = oudeTeBetalen(t);
  for (let i = 1; i <= 9; i++) {
    assert.equal(t.call('POST', 'naar-cynthia', { id: b }, { nu: NU + i * 1000 }).status, 200, 'poging ' + i);
    const w = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(b).id, { nu: NU + i * 1000 + 10 });
    if (w && w.actie === 'versturen') t.routes.nogBetalen.uitkomst(t.fdb, w.id, 'verzenden', 'mislukt', { reden: 'proef' }, NU + i * 1000 + 20);
  }
  const r9 = t.call('POST', 'naar-cynthia', { id: b }, { nu: NU + 20000 });
  assert.equal(r9.status, 409);
  assert.match(r9.j.fout, /9 keer/);
});

test('al verstuurd en daarna teruggeboekt: de knop maakt geen tweede (dat loopt via Opnieuw betalen bij het signaal)', () => {
  const t = opzet();
  const a = oudeTeBetalen(t);
  t.call('POST', 'naar-cynthia', { id: a });
  let v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(a).id, { nu: NU + 60000 });
  assert.ok(!v.let_op.some((x) => /eerder naar Cynthia/.test(x)), 'eerste keer niet');
  t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'verstuurd', { message_id: 'proef-3', verzonden_op: '2026-11-19T12:31:00Z' }, NU + 61000);
  // de bank boekt hem terug (bankronde), David tikt daarna zelf op Naar Cynthia
  t.fdb.db.prepare("UPDATE factuur SET betaalspoor = 'te_betalen' WHERE id = ?").run(a);
  D.audit(t.fdb, { wie: 'bankcontrole', wat: 'betaalspoor_teruggeboekt', object_soort: 'factuur', object_id: a, voor: { betaalspoor: 'betaald_gezien' }, na: { betaalspoor: 'te_betalen' }, wanneer: new Date(NU + 3600000).toISOString() });
  const r = t.call('POST', 'naar-cynthia', { id: a }, { nu: NU + 2 * 3600000 });
  assert.equal(r.status, 409, 'al verstuurd = al bij Cynthia (de knop maakt geen tweede)');
});

// ───────────────────────────── Laat Cynthia kiezen ─────────────────────────────

test('Laat Cynthia kiezen: zelf + LET OP incasso, leverancier leert geen betaalwijze; alleen bij onbekend en met de schakelaar aan', () => {
  const t = opzet();
  const { id, lev } = nieuweFactuur(t, { betaalwijze: 'onbekend' });
  const voor = t.fdb.db.prepare('SELECT standaard_betaalwijze FROM leverancier WHERE id = ?').get(lev.id).standaard_betaalwijze;
  // uit → geweigerd, factuur onveranderd
  let r = bevestig(t, id, { betaalwijze: 'zelf', cynthia_kiest: true }, { nogBetalen: null });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /staat nog uit/);
  assert.equal(t.fac(id).status, 'te_beoordelen');
  // andere betaalwijze dan zelf
  assert.equal(bevestig(t, id, { betaalwijze: 'incasso', cynthia_kiest: true }).status, 400);
  assert.equal(bevestig(t, id, { betaalwijze: 'zelf', cynthia_kiest: 'ja' }).status, 400);
  // goed
  r = bevestig(t, id, { betaalwijze: 'zelf', cynthia_kiest: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.betaalspoor, 'te_betalen');
  assert.equal(r.j.nogbetalen.status, 'wacht');
  assert.ok(r.j.nogbetalen.let_op.includes('is misschien via incasso'), JSON.stringify(r.j.nogbetalen.let_op));
  assert.equal(t.fac(id).betaalwijze, 'zelf');
  assert.equal(t.fdb.db.prepare('SELECT standaard_betaalwijze FROM leverancier WHERE id = ?').get(lev.id).standaard_betaalwijze, voor, 'geen standaard geleerd');
  assert.equal(t.n("SELECT count(*) AS n FROM besluit WHERE factuur = ? AND stap = 'leren' AND veld = 'standaard_betaalwijze'", id), 0);
  assert.equal(t.n("SELECT count(*) AS n FROM besluit WHERE factuur = ? AND stap = 'betaalwijze' AND toelichting LIKE 'Laat Cynthia kiezen%'", id), 1);
  // de mail krijgt de LET OP ook bij het versturen (uit de database, niet uit de app)
  const v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(id).id, { nu: NU + 2 * 3600000 });
  assert.equal(v.actie, 'versturen');
  assert.ok(v.bericht.includes('LET OP - is misschien via incasso'), v.bericht);
  assert.ok(/ - LET OP$/.test(v.onderwerp), v.onderwerp);
  // bekende betaalwijze → geweigerd
  const z = nieuweFactuur(t, { betaalwijze: 'zelf' }).id;
  r = bevestig(t, z, { betaalwijze: 'zelf', cynthia_kiest: true });
  assert.equal(r.status, 409);
  assert.match(r.j.fout, /alleen als de betaalwijze onbekend/);
  // Privé → geweigerd (gaat nooit naar Cynthia), niets opgeslagen
  const p = nieuweFactuur(t, { entiteit: 'prive', betaalwijze: 'onbekend' }).id;
  r = bevestig(t, p, { betaalwijze: 'zelf', cynthia_kiest: true });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal(t.fac(p).status, 'te_beoordelen');
  // gewone keuze zelf bij onbekend: leert wél (ter vergelijking, kruisproef op het filter)
  const g = nieuweFactuur(t, { betaalwijze: 'onbekend', lev: 1 });
  t.fdb.db.prepare('UPDATE leverancier SET standaard_betaalwijze = NULL WHERE id = ?').run(g.lev.id);
  assert.equal(bevestig(t, g.id, { betaalwijze: 'zelf' }).status, 200);
  assert.equal(t.fdb.db.prepare('SELECT standaard_betaalwijze FROM leverancier WHERE id = ?').get(g.lev.id).standaard_betaalwijze, 'zelf');
  const g2 = nieuweFactuur(t, { betaalwijze: 'onbekend', lev: 1 });
  t.fdb.db.prepare('UPDATE leverancier SET standaard_betaalwijze = NULL WHERE id = ?').run(g2.lev.id);
  assert.equal(bevestig(t, g2.id, { betaalwijze: 'zelf', cynthia_kiest: true }).status, 200);
  assert.equal(t.fdb.db.prepare('SELECT standaard_betaalwijze FROM leverancier WHERE id = ?').get(g2.lev.id).standaard_betaalwijze, null);
});

// ───────────────────────────── SEPA-batch ─────────────────────────────

test('SEPA-batch: "ligt al bij Cynthia" als waarschuwing; zonder bewust aanvinken gaat hij niet mee; met wel; daarna vervalt de wachtende rij', () => {
  const t = opzet();
  const a = oudeTeBetalen(t);
  let { rij } = betaalRij(t, a);
  assert.ok(!(rij.waarschuwingen || []).some((w) => w.code === 'bij_cynthia'), 'nog niet bij Cynthia');
  t.call('POST', 'naar-cynthia', { id: a });
  ({ rij } = betaalRij(t, a));
  const w = (rij.waarschuwingen || []).find((x) => x.code === 'bij_cynthia');
  assert.ok(w && /ligt al bij Cynthia/.test(w.tekst), JSON.stringify(rij.waarschuwingen));
  const rek = t.call('GET', 'betalen').j.sepa.rekeningen.find((k) => k.entiteit === 'tolgaarde');
  assert.ok(rek, 'Tolgaarde heeft een batchrekening in het zaad');
  let vb = t.call('POST', 'sepa-batch', { rekening: rek.id, facturen: [a], voorbeeld: true });
  assert.equal(vb.status, 200, JSON.stringify(vb.j));
  assert.equal(vb.j.geweigerd.length, 1);
  assert.match(vb.j.geweigerd[0].reden, /ligt al bij Cynthia/);
  vb = t.call('POST', 'sepa-batch', { rekening: rek.id, facturen: [a], voorbeeld: true, bewust: [a + ':bij_cynthia'] });
  assert.equal(vb.j.geweigerd.length, 0, JSON.stringify(vb.j.geweigerd));
  const bt = t.call('POST', 'sepa-batch', { rekening: rek.id, facturen: [a], bewust: [a + ':bij_cynthia'], sleutel: vb.j.sleutel });
  assert.equal(bt.status, 200, JSON.stringify(bt.j));
  assert.equal(t.fac(a).betaalspoor, 'ingevoerd');
  // de wachtende rij gaat niet meer: vervallen (staat niet meer op te betalen)
  const v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(a).id, { nu: NU + 60000 });
  assert.deepEqual([v.actie, v.status], ['niet', 'vervallen']);
});

// ───────────────────────────── toch zelf, terugboeking ─────────────────────────────

test('Toch zelf betalen (incasso niet gezien) → rij toch_zelf met LET OP; schakelaar uit → geen rij', () => {
  const t = opzet();
  for (const aan of ['auto', null]) {
    const i = nieuweFactuur(t, { betaalwijze: 'incasso' }).id;
    assert.equal(bevestig(t, i, {}, { nogBetalen: aan }).j.betaalspoor, 'incasso_verwacht');
    const sid = D.nieuwId();
    t.fdb.db.prepare("INSERT INTO signaal (id, sleutel, soort, titel, facturen, aangemaakt_op) VALUES (?, ?, 'incasso_niet_gezien', 'proef', ?, ?)")
      .run(sid, 'proef-' + i, JSON.stringify([i]), new Date(NU).toISOString());
    const r = t.call('POST', 'signaal', { id: sid, knop: 'toch_zelf_betalen' }, { nu: NU + 60000, nogBetalen: aan });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(t.fac(i).betaalspoor, 'te_betalen');
    if (aan === 'auto') {
      assert.equal(r.j.nogbetalen.status, 'wacht');
      const rij = t.rij(i);
      assert.deepEqual([rij.aanleiding, rij.volgnummer, rij.status], ['toch_zelf', 1, 'wacht']);
      const lo = JSON.parse(rij.let_op);
      assert.ok(lo.some((x) => /David koos toch zelf betalen/.test(x)), rij.let_op);
      assert.ok(!lo.includes('is misschien via incasso'), 'geen dubbele incassoregel');
      const v = t.routes.nogBetalen.voorbereid(t.fdb, rij.id, { nu: NU + 120000 });
      assert.ok(v.bericht.includes('LET OP - stond eerst op incasso'), v.bericht);
    } else {
      assert.equal(r.j.nogbetalen, undefined);
      assert.equal(t.rij(i), undefined);
      assert.equal(betaalRij(t, i, { nogBetalen: null }).rij.cynthia.status, 'geen');
    }
  }
});

test('Opnieuw betalen bij een terugboeking → rij toch_zelf met LET OP teruggeboekt en "ging al eerder"; Leverancier incasseert → geen rij', () => {
  const t = opzet();
  const terugTx = (a) => {
    const f = t.fac(a);
    const b = t.fdb.db.prepare("SELECT * FROM bank_transactie WHERE entiteit = 'tolgaarde' AND verwijderd_op IS NULL AND bedrag_centen < 0 LIMIT 1").get();
    const tid = D.nieuwId();
    D.voegToe(t.fdb, 'bank_transactie', { id: tid, bestand: b.bestand, rekening: b.rekening, entiteit: 'tolgaarde', eigen_iban: b.eigen_iban, boekdatum: '2026-11-20', bedrag_centen: f.incl,
      valuta: 'EUR', tegenpartij_naam: 'Proef terug', tegenpartij_iban: f.iban, formaat: b.formaat, entry_ref: 'proef:terug-' + tid, alleen_eigenaar: 0, aangemaakt_op: new Date(NU + 86400000).toISOString() });
    return tid;
  };
  const maak = () => {
    const a = oudeTeBetalen(t);
    // was verstuurd naar Cynthia, betaald gezien
    t.call('POST', 'naar-cynthia', { id: a });
    const v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(a).id, { nu: NU + 60000 });
    t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', 'verstuurd', { message_id: 'proef-t' + a.slice(-4), verzonden_op: '2026-11-19T12:31:00Z' }, NU + 61000);
    t.fdb.db.prepare("UPDATE factuur SET betaalspoor = 'betaald_gezien', betaald_gezien_op = '2026-11-19' WHERE id = ?").run(a);
    const tid = terugTx(a);
    const sid = D.nieuwId();
    t.fdb.db.prepare("INSERT INTO signaal (id, sleutel, soort, titel, entiteit, transacties, facturen, aangemaakt_op) VALUES (?, ?, 'teruggeboekt', 'proef', 'tolgaarde', ?, ?, ?)")
      .run(sid, 'proef-terug-' + a, JSON.stringify([tid]), JSON.stringify([a]), new Date(NU + 86400000).toISOString());
    return { a, sid };
  };
  const x = maak();
  const nu2 = NU + 2 * 86400000;
  const r = t.call('POST', 'signaal', { id: x.sid, knop: 'opnieuw_betalen' }, { nu: nu2 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(t.fac(x.a).betaalspoor, 'te_betalen');
  assert.equal(r.j.nogbetalen && r.j.nogbetalen.status, 'wacht', JSON.stringify(r.j));
  const rij = t.rij(x.a);
  assert.deepEqual([rij.aanleiding, rij.status], ['toch_zelf', 'wacht']);
  const lo = JSON.parse(rij.let_op);
  assert.ok(lo.some((y) => /door de bank teruggeboekt/.test(y)) && lo.some((y) => /ging al eerder naar Cynthia \(19-11\)/.test(y)), rij.let_op);
  assert.equal(betaalRij(t, x.a, { nu: nu2 }).rij.cynthia.status, 'wacht');
  // Codex-review MOET 1: dat verzoek gaat weg; een tweede signaal over dezelfde terugboeking (spoor staat al op te betalen) maakt géén tweede
  const v2 = t.routes.nogBetalen.voorbereid(t.fdb, rij.id, { nu: nu2 + 60000 });
  t.routes.nogBetalen.uitkomst(t.fdb, v2.id, 'verzenden', 'verstuurd', { message_id: 'proef-t2', verzonden_op: new Date(nu2 + 61000).toISOString() }, nu2 + 61000);
  const sid2 = D.nieuwId();
  t.fdb.db.prepare("INSERT INTO signaal (id, sleutel, soort, titel, entiteit, transacties, facturen, aangemaakt_op) VALUES (?, ?, 'teruggeboekt', 'proef', 'tolgaarde', ?, ?, ?)")
    .run(sid2, 'proef-terug2-' + x.a, JSON.stringify([terugTx(x.a)]), JSON.stringify([x.a]), new Date(nu2 + 120000).toISOString());
  const r3 = t.call('POST', 'signaal', { id: sid2, knop: 'opnieuw_betalen' }, { nu: nu2 + 180000 });
  assert.equal(r3.status, 200, JSON.stringify(r3.j));
  assert.equal(r3.j.nogbetalen, undefined, 'geen tweede betaalverzoek');
  assert.equal(t.rijen(x.a).length, 2, 'eerste (verstuurd) + toch_zelf (verstuurd)');
  // een echte nieuwe cyclus (weer betaald gezien, de bankronde boekt opnieuw terug) mag wel weer één
  t.fdb.db.prepare("UPDATE factuur SET betaalspoor = 'te_betalen' WHERE id = ?").run(x.a);
  D.audit(t.fdb, { wie: 'bankcontrole', wat: 'betaalspoor_teruggeboekt', object_soort: 'factuur', object_id: x.a, voor: { betaalspoor: 'betaald_gezien' }, na: { betaalspoor: 'te_betalen' }, wanneer: new Date(nu2 + 86400000).toISOString() });
  const sid3 = D.nieuwId();
  t.fdb.db.prepare("INSERT INTO signaal (id, sleutel, soort, titel, entiteit, transacties, facturen, aangemaakt_op) VALUES (?, ?, 'teruggeboekt', 'proef', 'tolgaarde', ?, ?, ?)")
    .run(sid3, 'proef-terug3-' + x.a, JSON.stringify([terugTx(x.a)]), JSON.stringify([x.a]), new Date(nu2 + 86400000).toISOString());
  const r4 = t.call('POST', 'signaal', { id: sid3, knop: 'opnieuw_betalen' }, { nu: nu2 + 86400000 + 60000 });
  assert.equal(r4.status, 200, JSON.stringify(r4.j));
  assert.equal(r4.j.nogbetalen && r4.j.nogbetalen.status, 'wacht', 'nieuwe terugboeking = één nieuw verzoek');
  assert.equal(t.rijen(x.a).length, 3);
  // Leverancier incasseert: spoor incasso verwacht, geen betaalverzoek
  const y = maak();
  const r2 = t.call('POST', 'signaal', { id: y.sid, knop: 'leverancier_incasseert' }, { nu: nu2 });
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.equal(t.fac(y.a).betaalspoor, 'incasso_verwacht');
  assert.equal(r2.j.nogbetalen, undefined);
  assert.equal(t.rijen(y.a).length, 1, 'alleen de oude, verstuurde rij');
});

test('routes: naar-cynthia staat in ROUTES.POST en past in het app-routepatroon', () => {
  assert.ok(F.ROUTES.POST.includes('naar-cynthia'));
  assert.ok(/^[a-z0-9/-]{1,64}$/.test('naar-cynthia'));
});

// ───────────────────────────── wv3911 (C08): al betaald via kaart of PayPal ─────────────────────────────

// Een creditcardregel (verzonnen kaart, bestand en handelaar) aan een factuur hangen
function kaartKoppel(t, factuurId, o) {
  o = o || {};
  const rek = t.fdb.db.prepare("SELECT id FROM rekening WHERE entiteit = 'tolgaarde' ORDER BY id LIMIT 1").get();
  const w = o.op || new Date(NU - 7200000).toISOString();
  let kaart = t.fdb.db.prepare('SELECT id FROM kaart LIMIT 1').get();
  if (!kaart) {
    kaart = { id: D.nieuwId() };
    t.fdb.db.prepare("INSERT INTO kaart (id, uitgever, klantnummer, laatste4, entiteit, rekening, aangemaakt_door, aangemaakt_op) VALUES (?, 'ICS', '12345678', '0000', 'tolgaarde', ?, 'proef', ?)").run(kaart.id, rek.id, w);
    t.fdb.db.prepare("INSERT INTO kaart_bestand (id, kaart, sha256, formaat, aantal, nieuw, geupload_door, geupload_op) VALUES (?, ?, ?, 'ics_csv', 1, 1, 'proef', ?)").run(D.nieuwId(), kaart.id, crypto.randomBytes(32).toString('hex'), w);
  }
  const best = t.fdb.db.prepare('SELECT id FROM kaart_bestand WHERE kaart = ? LIMIT 1').get(kaart.id);
  t.fdb.db.prepare("INSERT INTO kaart_regel (id, kaart, bestand, sleutel, soort, transactiedatum, omschrijving, bedrag_centen, overzicht, handelaar, factuur, koppeling_op, aangemaakt_op) " +
    "VALUES (?, ?, ?, ?, 'transactie', '2026-11-12', 'PROEFWINKEL ONLINE', ?, '2026-11', ?, ?, ?, ?)")
    .run(D.nieuwId(), kaart.id, best.id, crypto.randomBytes(32).toString('hex'), o.centen || 41281, o.handelaar === undefined ? 'Proefwinkel' : o.handelaar, factuurId, w, w);
}

test('C08: aan een kaartregel gekoppeld → niet naar Cynthia en niet in een batch, met de regel in de reden; Toch betalen is de uitweg', () => {
  const t = opzet();
  const id = oudeTeBetalen(t);
  kaartKoppel(t, id);
  const REDEN = 'al betaald via kaart/PayPal (creditcard, 12-11-2026, Proefwinkel, € 412,81)';
  let { rij } = betaalRij(t, id);
  assert.deepEqual(rij.cynthia, { status: 'geen', op: null, reden: null, knop: null, niet: REDEN, toch_betalen: true });
  assert.equal(rij.batch_reden, REDEN, 'SEPA-batch weigert met dezelfde reden');
  // knop Naar Cynthia geweigerd met de reden
  let r = t.call('POST', 'naar-cynthia', { id });
  assert.equal(r.status, 409);
  assert.match(JSON.stringify(r.j), /al betaald via kaart\/PayPal \(creditcard/);
  // sepa-batch op de rekening: geweigerd met de reden
  const rek = t.fdb.db.prepare("SELECT id FROM rekening WHERE entiteit = 'tolgaarde' AND controle = 1 ORDER BY id LIMIT 1").get();
  assert.ok(rek, 'zaad heeft een rekening met controle');
  r = t.call('POST', 'sepa-batch', { rekening: rek.id, facturen: [id] });
  assert.equal(r.status, 409);
  assert.deepEqual(r.j.geweigerd, [{ id, reden: REDEN }]);
  // uitweg: alleen David in zijn app
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id }, { rol: t.pm() }).status, 403);
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id }, { rol: { soort: 'eigenaar', wie: 'david (proef)', entiteiten: null, ingang: 'fac' } }).status, 403, 'niet buiten de eigen app');
  const f0 = t.fac(id);
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id, versie: f0.versie + 3 }).status, 409);
  r = t.call('POST', 'kaart-toch-betalen', { id, versie: f0.versie });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(t.n("SELECT count(*) AS n FROM besluit WHERE factuur = ? AND stap = 'kaart_paypal' AND veld = 'toch_betalen' AND waarde = '1' AND bron = 'mens'", id), 1);
  assert.equal(t.n("SELECT count(*) AS n FROM audit WHERE object_id = ? AND wat = 'kaart_paypal_toch_betalen'", id), 1);
  assert.equal(t.rij(id), undefined, 'Toch betalen verstuurt zelf niets');
  ({ rij } = betaalRij(t, id));
  assert.deepEqual(rij.cynthia, { status: 'geen', op: null, reden: null, knop: 'naar', niet: null });
  assert.notEqual(rij.batch_reden, REDEN);
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id }).status, 409, 'tweede keer: niets meer tegen te houden');
  // daarna gaat Naar Cynthia gewoon (verse vingerafdruk)
  r = t.call('POST', 'naar-cynthia', { id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test('C08: kaartregel al gekoppeld vóór Bevestigen → geen betaalverzoek, wel de reden; PayPal telt ook; vangnet onbetaald slaat PayPal over', () => {
  const t = opzet();
  const f = nieuweFactuur(t);
  kaartKoppel(t, f.id, { handelaar: null, centen: 100 });
  const b = bevestig(t, f.id);
  assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.equal(t.rij(f.id), undefined);
  assert.deepEqual(b.j.nogbetalen, { niet: 'al betaald via kaart/PayPal (creditcard, 12-11-2026, PROEFWINKEL ONLINE, € 1,00)' });
  // PayPal (vreemde valuta, met tegenpartij)
  const p = oudeTeBetalen(t);
  t.fdb.db.prepare("INSERT INTO paypal_regel (id, account, event_code, status, tijdstip, datum, bedrag_centen, valuta, tegenpartij, factuur, aangemaakt_op) VALUES ('PPPROEF0911', 'ACCOUNT01', 'T0006', 'S', '2026-11-18T10:00:00Z', '2026-11-18', -123456, 'USD', 'Proef  Software Inc', ?, ?)").run(p, new Date(NU - 3600000).toISOString());
  const { rij } = betaalRij(t, p);
  assert.equal(rij.cynthia.niet, 'al betaald via kaart/PayPal (PayPal, 18-11-2026, Proef Software Inc, USD 1.234,56)');
  const KA = require(path.join(ROOT, 'facturen-kaart.js'));
  assert.equal(KA.onbetaald(t.fdb).some((x) => x.id === p), false, 'PayPal-betaald = geen onbetaald-kaart');
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id: p }).status, 200);
  assert.equal(KA.onbetaald(t.fdb).some((x) => x.id === p), true, 'na Toch betalen weer in het vangnet');
  assert.equal(betaalRij(t, p).rij.cynthia.knop, 'naar');
  // Codex MOET 1: een kaartregel die ná Toch betalen gekoppeld wordt, houdt hem weer tegen (het besluit gold de oude koppeling)
  kaartKoppel(t, p, { centen: 5000, op: new Date(NU + 60000).toISOString() });
  const na = betaalRij(t, p, { nu: NU + 120000 }).rij;
  assert.deepEqual([na.cynthia.knop, na.cynthia.toch_betalen, na.batch_reden], [null, true, 'al betaald via kaart/PayPal (creditcard, 12-11-2026, Proefwinkel, € 50,00)']);
  assert.equal(KA.onbetaald(t.fdb).some((x) => x.id === p), false);
  assert.equal(t.call('POST', 'kaart-toch-betalen', { id: p }, { nu: NU + 180000 }).status, 200, 'opnieuw Toch betalen kan');
  assert.equal(betaalRij(t, p, { nu: NU + 240000 }).rij.cynthia.knop, 'naar');
});

test('C08 (Codex ZOU 1): na een mislukte verzending en daarna een kaartkoppeling: reden en Toch betalen, geen Stuur opnieuw', () => {
  const t = opzet();
  const f = nieuweFactuur(t);
  assert.equal(bevestig(t, f.id).status, 200);
  const rij = t.rij(f.id);
  assert.equal(t.routes.nogBetalen.voorbereid(t.fdb, rij.id, { nu: NU + 2 * 3600000 }).actie, 'versturen');
  assert.equal(t.routes.nogBetalen.uitkomst(t.fdb, rij.id, 'verzenden', 'mislukt', { reden: 'proef: zeker niet verstuurd' }, NU + 2 * 3600000), true);
  kaartKoppel(t, f.id);
  const c = betaalRij(t, f.id).rij.cynthia;
  assert.deepEqual([c.status, c.knop, c.toch_betalen], ['mislukt', null, true]);
});

// ───────────────────────────── wv4660: administratie die David zelf betaalt (SEL) ─────────────────────────────

test('wv4660: SEL betaal je zelf — Bevestigen zonder betaalverzoek, geen knop Naar Cynthia, "Laat Cynthia kiezen" geweigerd, database weigert ook', () => {
  const t = opzet();
  // het zaad zet SEL na de migratie neer (zelf_betalen 0); in productie zet M35 SEL aan
  t.fdb.db.prepare("UPDATE entiteit SET zelf_betalen = 1 WHERE sleutel = 'sel'").run();
  // Bevestigen zelf: naar de boekhouding (opdracht) en op de betaallijst, maar geen rij naar Cynthia
  const s = nieuweFactuur(t, { entiteit: 'sel' }).id;
  let r = bevestig(t, s);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.betaalspoor, 'te_betalen');
  assert.ok(r.j.opdracht && r.j.opdracht.id, 'gaat gewoon naar de boekhouding');
  assert.deepEqual(r.j.nogbetalen, { niet: 'SEL betaal je zelf' });
  assert.equal(t.rij(s), undefined);
  // betaallijst: geen knop, wel de reden
  const { rij } = betaalRij(t, s);
  assert.ok(rij, 'staat op Davids eigen betaallijst');
  assert.deepEqual([rij.cynthia.status, rij.cynthia.knop, rij.cynthia.niet], ['geen', null, 'SEL betaal je zelf']);
  // knop Naar Cynthia: geweigerd
  r = t.call('POST', 'naar-cynthia', { id: s });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.match(r.j.fout, /SEL betaal je zelf/);
  // "Laat Cynthia kiezen": geweigerd, niets bevestigd
  const k = nieuweFactuur(t, { entiteit: 'sel', betaalwijze: 'onbekend' }).id;
  r = bevestig(t, k, { betaalwijze: 'zelf', cynthia_kiest: true });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.match(r.j.fout, /SEL betaal je zelf/);
  assert.equal(t.fac(k).status, 'te_beoordelen');
  // de database zelf: ook een rechtstreekse rij wordt geweigerd (trigger uit M35)
  const w = new Date(NU).toISOString();
  assert.throws(() => D.voegToe(t.fdb, 'betaal_verzending', { id: D.nieuwId(), factuur: s, aanleiding: 'knop', volgnummer: 1, entiteit: 'sel', aan: 'nogbetalen@huisartsentolgaarde.nl', status: 'wacht',
    verstuur_na: w, aangemaakt_door: 'proef', aangemaakt_op: w, bijgewerkt_op: w }), /niet een administratie die David zelf betaalt/);
  // detail: de app weet dat SEL zelf betaald wordt (geen knop "Laat Cynthia kiezen")
  const d = t.call('GET', 'factuur/' + k);
  assert.equal(d.status, 200, JSON.stringify(d.j));
  assert.equal(d.j.entiteiten.find((e) => e.sleutel === 'sel').zelf_betalen, true);
  assert.equal(d.j.entiteiten.find((e) => e.sleutel === 'tolgaarde').zelf_betalen, undefined);
  // een andere zakelijke administratie gaat nog wel naar Cynthia
  const g = nieuweFactuur(t, { entiteit: 'groenhouten' }).id;
  assert.equal(bevestig(t, g).j.nogbetalen.status, 'wacht');
  assert.equal(t.rij(g).entiteit, 'groenhouten');
});

test('wv4660 M35: kolom zelf_betalen erbij met SEL aan, de rest uit; herhaalbaar; een latere keuze blijft staan', () => {
  const t = opzet();
  const ent = () => Object.fromEntries(t.fdb.db.prepare('SELECT sleutel, zelf_betalen FROM entiteit').all().map((e) => [e.sleutel, e.zelf_betalen]));
  // terug naar schema 34 (zonder kolom en met de oude trigger), dan opnieuw openen: M35 zet SEL aan
  t.fdb.db.exec('DROP TRIGGER betaal_verzending_nieuw; ALTER TABLE entiteit DROP COLUMN zelf_betalen; DELETE FROM schema_migratie WHERE versie = 35');
  const dir = t.fdb.dir;
  D.sluit(t.fdb);
  let f = D.open(dir);
  assert.deepEqual(f.toegepast, [35]);
  t.fdb = f;
  const e1 = ent();
  assert.equal(e1.sel, 1);
  assert.ok(Object.entries(e1).every(([s, v]) => s === 'sel' || v === 0), JSON.stringify(e1));
  assert.ok(f.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'betaal_verzending_nieuw'").get().sql.includes('zelf_betalen = 0'));
  assert.throws(() => f.db.prepare("UPDATE entiteit SET zelf_betalen = 2 WHERE sleutel = 'sel'").run(), /CHECK/);
  // David zet SEL later uit; opnieuw migreren laat dat staan
  f.db.prepare("UPDATE entiteit SET zelf_betalen = 0 WHERE sleutel = 'sel'").run();
  f.db.exec('DELETE FROM schema_migratie WHERE versie = 35');
  D.sluit(f);
  f = D.open(dir);
  assert.deepEqual(f.toegepast, [35]);
  t.fdb = f;
  assert.equal(ent().sel, 0);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  D.sluit(f);
});

test('wv4958: vangnet onbetaald leest het betaalverzoek uit de database: verstuurd = geen kaart, open kaart dicht; mislukt = wel kaart', () => {
  const t = opzet();
  const KA = require(path.join(ROOT, 'facturen-kaart.js'));
  const plan = (id, punten) => KA.onbetaaldPlan({ rijen: KA.onbetaald(t.fdb).filter((x) => x.id === id).map((x) => Object.assign(x, { bank_tot: '2027-01-31', kaart_tot: null })),
    punten: punten || [], vandaag: '2027-01-31', nuKort: '31-1 08:00' });
  const nooit = oudeTeBetalen(t);
  assert.equal(plan(nooit).zet.length, 1, 'nooit verstuurd = kaart');
  const stuur = (id, naar) => {
    assert.equal(t.call('POST', 'naar-cynthia', { id }).status, 200);
    assert.deepEqual([plan(id).zet.length], [0], 'staat klaar = geen kaart');
    const v = t.routes.nogBetalen.voorbereid(t.fdb, t.rij(id).id, { nu: NU + 3600000 });
    assert.equal(v.actie, 'versturen');
    assert.equal(t.routes.nogBetalen.uitkomst(t.fdb, v.id, 'verzenden', naar, naar === 'verstuurd' ? { verzonden_op: '2026-11-19T13:30:00Z' } : { reden: 'proef' }, NU + 3600000), true);
  };
  stuur(nooit, 'verstuurd');
  const sleutel = 'facturen-onbetaald-' + nooit;
  const p = plan(nooit, [{ sleutel, status: 'open' }]);
  assert.equal(p.zet.length, 0);
  assert.deepEqual(p.dicht.map((d) => d.bewijs), ['31-1 08:00: Ligt bij Cynthia sinds 19-11-2026.']);
  const fout = oudeTeBetalen(t, { lev: 1 });
  stuur(fout, 'mislukt');
  assert.equal(plan(fout).zet.length, 1, 'mislukt = kaart');
});
