'use strict';
// wv5161: de Code-knopen van n8n AI - Gmail-haal en van het lees-luik (tools/n8n/gmail-haal), nagespeeld met een nep-Google en een nepklok.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const MAP = path.join(__dirname, '..', 'tools', 'n8n', 'gmail-haal');
const lees = (f) => fs.readFileSync(path.join(MAP, f), 'utf8');
const NepLuxon = { fromISO: (s) => { const d = new Date(s); return { isValid: !isNaN(d), setZone: () => ({ isValid: true, toISO: () => new Date(+d + 3600000).toISOString().slice(0, 19) + '+01:00' }) }; } };

function wereld(google, teller) {
  let nu = 1000; const runs = {}, log = { url: [], wacht: 0, boek: [] };
  class Datum extends Date { static now() { return nu; } }
  const $ = (n) => { const r = runs[n] || []; const kies = (k) => r[k === undefined ? r.length - 1 : k] || []; return { isExecuted: r.length > 0, all: (b, k) => kies(k), first: (b, k) => kies(k)[0] }; };
  const code = (naam, bestand, inn, run) => {
    const uit = new Function('$input', '$', '$runIndex', 'Date', 'Math', 'console', 'DateTime', lees(bestand))({ all: () => inn, first: () => inn[0] }, $, run, Datum, Object.assign(Object.create(Math), { random: () => 0, max: Math.max, min: Math.min, ceil: Math.ceil, floor: Math.floor, round: Math.round }), { log() {} }, NepLuxon);
    (runs[naam] = runs[naam] || [])[run] = uit; return uit;
  };
  const haal = (gm) => {   // de keten van Gmail-haal, zoals bouw.py hem legt
    const eigen = {}; for (const k of ['Plan', 'Portie', 'Weeg', 'Vragen', 'Gmail privé', 'Gmail Doktersmaten']) { eigen[k] = runs[k]; delete runs[k]; }
    let s = code('Plan', 'plan.js', [{ json: { gm } }], 0);
    for (let k = 0; ; k++) {
      assert.ok(k < 40, 'lus stopt niet');
      const p = code('Portie', 'portie.js', s, k)[0].json;
      const t = teller ? teller(p, nu) : { ok: true, wacht_ms: p.pauze_ms }; log.boek.push({ nu, ...p, t });
      const w = code('Weeg', 'weeg.js', [{ json: t }], k)[0].json;
      if (w.druk) { s = [{ json: w }]; break; }
      nu += w.wacht_s * 1000; log.wacht += w.wacht_s;
      if (w.alleen_tellen) { s = [{ json: w }]; if (w.open.length) continue; break; }
      const v = code('Vragen', 'vragen.js', [{ json: w }], k);
      const knoop = w.postvak === 'prive' ? 'Gmail privé' : 'Gmail Doktersmaten';
      (runs[knoop] = runs[knoop] || [])[k] = v.map((x) => { log.url.push(x.json.url); return { json: google(x.json.url, nu) }; });
      nu += 300;
      s = code('Beoordeel', 'beoordeel.js', runs[knoop][k], k);
      if (!(s[0].json.open.length > 0 && s[0].json.op !== true)) break;
    }
    const uit = code('Uit', 'uit.js', s, 0);
    for (const k in eigen) if (eigen[k]) runs[k] = eigen[k]; else delete runs[k];
    return uit;
  };
  return { runs, log, code, haal, klok: () => nu };
}
const ok = (body) => ({ statusCode: 200, body });
const weiger = (st, reason, message) => ({ statusCode: st, body: { error: { code: st, message: message || reason, errors: reason ? [{ reason, message: message || reason }] : [], status: reason ? undefined : 'PERMISSION_DENIED' } } });
const gm = (verzoeken, x) => Object.assign({ postvak: 'prive', deel: 'luik', wie: 'toets', max_ms: 60000, verzoeken }, x);

test('alles gelukt: elk antwoord op zijn plaats, porties van hooguit 1.000', () => {
  const w = wereld((u) => ok({ id: u.split('/').pop() }));
  const uit = w.haal(gm(Array.from({ length: 60 }, (_, i) => ({ pad: 'messages/a' + i, kost: 20 }))));
  assert.deepEqual(uit.map((x) => x.json.id), Array.from({ length: 60 }, (_, i) => 'a' + i));
  assert.deepEqual(w.log.boek.map((b) => b.kost), [1000, 200]);
});
test('één weigering met limietreden: wachten, alleen de geweigerde opnieuw, reden naar de teller', () => {
  let n = 0; const w = wereld((u) => (/m2$/.test(u) && n++ === 0 ? weiger(403, 'rateLimitExceeded') : ok({ id: u.split('/').pop() })));
  const uit = w.haal(gm([1, 2, 3].map((i) => ({ pad: 'messages/m' + i, kost: 20 }))));
  assert.deepEqual(uit.map((x) => x.json.id), ['m1', 'm2', 'm3']);
  assert.equal(w.log.url.length, 4); assert.ok(w.log.wacht >= 5);
  assert.equal(w.log.boek[1].weigering, '403 rateLimitExceeded'); assert.equal(w.log.boek[1].pauze_ms, 5000);
});
test('blijvend 429: druk met wacht_s, binnen het geduld van de vrager', () => {
  const w = wereld(() => ({ statusCode: 429, body: 'Too many requests' }));
  const uit = w.haal(gm([{ pad: 'messages?q=x', kost: 5 }]));
  assert.equal(uit[0].json.error.druk, true); assert.ok(uit[0].json.error.wacht_s >= 1); assert.match(uit[0].json.error.message, /429/);
  assert.ok(w.klok() <= 1000 + 62000, String(w.klok()));
  const snel = wereld(() => weiger(429, 'userRateLimitExceeded')); const u2 = snel.haal(gm([{ pad: 'labels', kost: 1 }], { max_ms: 3000 }));
  assert.equal(u2[0].json.error.druk, true); assert.equal(snel.log.url.length, 1);
});
test('eigen teller vol: druk zonder dat er iets bij Google gevraagd is; teller weg: gewoon lezen', () => {
  const w = wereld(() => ok({}), () => ({ ok: false, wacht_ms: 90000 }));
  const uit = w.haal(gm([{ pad: 'messages/x', kost: 60 }]));
  assert.deepEqual([uit[0].json.error.druk, uit[0].json.error.wacht_s, w.log.url.length], [true, 90, 0]); assert.match(uit[0].json.error.message, /eigen teller/);
  const z = wereld(() => ok({ id: 'x' }), () => ({ error: 'databank weg' })); assert.equal(z.haal(gm([{ pad: 'messages/x', kost: 60 }]))[0].json.id, 'x');
  const t = wereld(() => { throw new Error('niet halen'); }); assert.deepEqual(t.haal(gm([{ pad: '', kost: 60 }]))[0].json, { ok: true });
});
test('404 is een antwoord; 5xx en verbinding weg nog twee keer; gewone 403 één keer, met reden', () => {
  const a = wereld(() => weiger(404, 'notFound', 'Requested entity was not found.')); assert.match(a.haal(gm([{ pad: 'messages/x', kost: 20 }]))[0].json.error.message, /not found\. \[404 notFound\]/); assert.equal(a.log.url.length, 1);
  const b = wereld(() => ({ error: { message: 'socket hang up' } })); const ub = b.haal(gm([{ pad: 'messages/x', kost: 20 }])); assert.equal(b.log.url.length, 3); assert.equal(ub[0].json.error.message, 'socket hang up'); assert.ok(!ub[0].json.error.druk);
  const c = wereld(() => weiger(403, 'insufficientPermissions', 'nee')); const uc = c.haal(gm([{ pad: 'messages/x', kost: 20 }])); assert.equal(c.log.url.length, 2); assert.match(uc[0].json.error.message, /403 insufficientPermissions/);
});
test('alleen vaste Gmail-paden van het eigen postvak', () => {
  for (const pad of ['messages/../../x', 'https://x.nl', 'messages/send\n', 'drafts', 'messages/a b', 'users/x', 'threads/a/modify']) assert.throws(() => wereld(() => ok({})).haal(gm([{ pad, kost: 1 }])), /ongeldig/, pad);
  assert.throws(() => wereld(() => ok({})).haal(gm([{ pad: 'labels', kost: 1 }], { postvak: 'ander' })), /onbekend postvak/);
});

// ── lees-luik: mail_zoeken van vraag tot antwoord ──
const BERICHT = (id) => ({ id, threadId: 't' + id, internalDate: '1766600000000', snippet: 'foto&#39;s &lt;a&gt; &amp;lt;', labelIds: ['INBOX', 'Label_1'], payload: { headers: [{ name: 'From', value: 'a@voorbeeld.nl' }, { name: 'To', value: 'b@voorbeeld.nl' }, { name: 'CC', value: 'c@voorbeeld.nl' }, { name: 'Subject', value: 'O ' + id }, { name: 'Reply-To', value: 'r@voorbeeld.nl' }] } });
function zoek(google, teller) {
  const w = wereld(google, teller), v = { query: 'x', max: 25, gm_tot: 61000, gm: gm([{ pad: 'messages?maxResults=25&q=x', kost: 5 }], { wie: 'mail_zoeken' }) };
  w.runs['Valideer verzoek'] = [[{ json: v }]];
  w.runs.Zoeklijst = [w.haal(v.gm)];
  const k = w.code('Zoekkoppen', 'luik-zoekkoppen.js', w.runs.Zoeklijst[0], 0);
  if (k[0].json.gm) w.runs['Koppen halen'] = [w.haal(k[0].json.gm)];
  return Object.assign(w.code('Formatteer mails', 'luik-formatteer-mails.js', k, 0)[0].json, { _w: w });
}
const LIJST = ok({ messages: [{ id: 'aa1' }, { id: 'aa2' }] }), LABELS = ok({ labels: [{ id: 'Label_1', name: 'NIEUWS' }] });
const goed = (u) => (/messages\?/.test(u) ? LIJST : /labels$/.test(u) ? LABELS : ok(BERICHT(/messages\/(\w+)/.exec(u)[1])));
test('mail_zoeken: zelfde velden als voorheen, elke mail één keer en alleen de kop', () => {
  const r = zoek(goed);
  assert.equal(r.aantal, 2); assert.equal(r.fout, undefined);
  assert.deepEqual(r.mails[0], { id: 'aa1', thread_id: 'taa1', datum: '2025-12-24T18:13:20.000Z', datum_lokaal: '2025-12-24T19:13:20+01:00', dag_lokaal: '2025-12-24', van: 'a@voorbeeld.nl', aan: 'b@voorbeeld.nl', cc: 'c@voorbeeld.nl', bcc: '', antwoord_aan: 'r@voorbeeld.nl', onderwerp: 'O aa1', snippet: "foto's <a> &lt;", labels: ['NIEUWS', 'INBOX'] });
  assert.equal(r._w.log.url.filter((u) => /aa1/.test(u)).length, 1); assert.equal(r._w.log.boek.reduce((n, b) => n + b.kost, 0), 5 + 1 + 40);
});
test('mail_zoeken: geen treffers = nul zonder fout; limiet = druk en geen veld mails; storing = fout', () => {
  const leeg = zoek((u) => (/messages\?/.test(u) ? ok({ resultSizeEstimate: 0 }) : LABELS)); assert.deepEqual([leeg.aantal, leeg.mails.length, leeg.fout, leeg.druk], [0, 0, undefined, undefined]);
  for (const g of [() => weiger(429, 'rateLimitExceeded'), (u) => (/messages\/aa2/.test(u) ? weiger(403, 'userRateLimitExceeded') : goed(u))]) { const r = zoek(g); assert.equal(r.druk, true); assert.equal('mails' in r, false); assert.match(r.fout, /niet "niets gevonden"/); assert.ok(r.wacht_s > 0); }
  const vol = zoek(goed, (p) => (p.wie === 'mail_zoeken' && p.kost > 5 ? { ok: false, wacht_ms: 70000 } : { ok: true, wacht_ms: 0 })); assert.equal(vol.druk, true); assert.equal('mails' in vol, false);
  const stuk = zoek(() => weiger(500, 'backendError')); assert.match(stuk.fout, /mail_zoeken mislukt/); assert.equal(stuk.druk, undefined);
  const deels = zoek((u) => (/messages\/aa2/.test(u) ? weiger(404, 'notFound') : goed(u))); assert.equal(deels.aantal, 1); assert.match(deels.fout, /deels mislukt/);
});
test('mail lezen: Forbidden van de Gmail-knoop krijgt een proefvraag; 404 blijft een fout, limiet wordt druk', () => {
  const loop = (google) => { const w = wereld(google), v = { mail_id: 'abc', gm_tot: 61000, gm: gm([{ pad: '', kost: 60 }]) }; w.runs['Valideer verzoek'] = [[{ json: v }]];
    const a = w.code('Weeg mail', 'luik-weeg-mail.js', [{ json: { error: 'Forbidden' } }], 0); assert.equal(a[0].json.proef, true); return w.code('Na proef', 'luik-na-proef.js', [{ json: w.haal(a[0].json.gm)[0].json }], 0)[0].json; };
  assert.deepEqual(loop(() => ok({ id: 'abc' })), { nogeens: true });
  assert.match(loop(() => weiger(404, 'notFound')).error.message, /Forbidden \[404 notFound\]/);
  assert.equal(loop(() => weiger(429, 'rateLimitExceeded')).error.druk, true);
  const w = wereld(() => ok({})), i = { json: { id: 'abc', text: 't' }, binary: { b: 1 } }; w.runs['Valideer verzoek'] = [[{ json: { gm_tot: 0, gm: {} } }]];
  assert.equal(w.code('Weeg mail', 'luik-weeg-mail.js', [i], 0)[0], i); assert.equal(w.code('Weeg mail', 'luik-weeg-mail.js', [{ json: { error: 'x' } }], 2)[0].json.proef, undefined);
});
test('alleen tellen: geboekt in porties van hooguit 2.500, nooit gemengd met halen; druk = niets geboekt', () => {
  const w = wereld(() => { throw new Error('niet halen'); }); const uit = w.haal(gm(Array.from({ length: 40 }, () => ({ pad: '', kost: 60 })), { deel: 'vast' }));
  assert.equal(uit.length, 40); assert.ok(uit.every((x) => x.json.ok === true)); assert.deepEqual(w.log.boek.map((b) => b.kost), [2400]);
  const g = wereld(() => { throw new Error('niet halen'); }); g.haal(gm(Array.from({ length: 40 }, () => ({ pad: '', kost: 140 })), { deel: 'vast' })); assert.deepEqual(g.log.boek.map((b) => b.kost), [2380, 2380, 840]);   // nooit afgekapt
  assert.throws(() => wereld(() => ok({})).haal(gm([{ pad: '', kost: 1 }, { pad: 'labels', kost: 1 }])), /door elkaar/);
  assert.equal(wereld(() => ok({}), () => ({ ok: false, wacht_ms: 1000 })).haal(gm([{ pad: '', kost: 60 }]))[0].json.error.druk, true);
});
test('Mail Processor: hooguit 17 nieuwe mails per postvak, altijd hele gesprekken, niets verloren', () => {
  const bron = lees('bouw.py'), m = /KIES = \(([\s\S]*?)\n\ndef bouw_mp/.exec(bron)[1];
  const js = m.split('\n').map((l) => /"(.*)"\)?$/.exec(l.trim())[1]).join('').replace(/\\n/g, '\n');
  const kies = new Function('alle', 'console', js + 'return nu;');
  const mail = (a, t, n) => Array.from({ length: n }, (_, i) => ({ json: { id: a + t + i, threadId: t, account: a } }));
  const alle = [...mail('david', 't1', 10), ...mail('david', 't2', 9), ...mail('david', 't3', 7), ...mail('groenhouten', 't9', 20)];
  const nu = kies(alle, { log() {} }); assert.deepEqual([...new Set(nu.map((i) => i.json.threadId))], ['t1', 't3', 't9']); assert.equal(nu.length, 37);
  assert.equal(kies(mail('david', 'x', 5), { log() {} }).length, 5);
});
