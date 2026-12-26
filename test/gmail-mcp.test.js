'use strict';
// wv5171: de Code-knopen van n8n AI - Gmail-MCP (tools/n8n/gmail-mcp), nagespeeld met een nep-Google en een nepteller. Alle data verzonnen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lees = (f) => fs.readFileSync(path.join(__dirname, '..', 'tools', 'n8n', 'gmail-mcp', f), 'utf8');
const UUR = 3600000;
const lok = (ms) => ({ isValid: true, setZone: () => lok(ms), toMillis: () => ms, toISO: () => new Date(ms + UUR).toISOString().slice(0, 19) + '+01:00', toFormat: () => new Date(ms + UUR).toISOString().slice(11, 16) });
const NepLuxon = { fromISO: (t) => lok(Date.parse(/^\d{4}-\d\d-\d\d$/.test(t) ? t + 'T00:00:00+01:00' : t)) };
const NU = Date.parse('2027-01-10T12:00:00Z');
class Datum extends Date { static now() { return NU; } }

function vraag(mcp, google, teller) {
  const runs = {}, log = { neem: [], google: [], klaar: [] };
  const $ = (n) => { const r = runs[n] || [], kies = (k) => r[k === undefined ? r.length - 1 : k] || []; return { isExecuted: r.length > 0, all: (b, k) => kies(k), first: (b, k) => kies(k)[0] }; };
  const code = (naam, bestand, inn, run) => { const uit = new Function('$input', '$', '$runIndex', 'Date', 'DateTime', lees(bestand))({ all: () => inn, first: () => inn[0] }, $, run, Datum, NepLuxon); (runs[naam] = runs[naam] || [])[run] = uit; return uit; };
  let s = code('Plan', 'plan.js', [{ json: { mcp: Object.assign({ stand: 'mcp', herkomst: 'gesprek', max: 10, max_ms: 60000 }, mcp) } }], 0);
  for (let k = 0; ; k++) {
    assert.ok(k < 5, 'lus stopt niet');
    const p = code('Stap', 'stap.js', s, k)[0].json; log.neem.push(p);
    const w = code('Weeg', 'weeg.js', [{ json: teller ? teller(p) : { ok: true, id: k + 1, wacht_ms: 0 } }], k)[0].json;
    if (!w.mag) { s = [{ json: w }]; break; }
    const v = code('Vragen', 'vragen.js', [{ json: w }], k);
    const a = v.map((x) => { const c = x.json.rpc.params; log.google.push(c); return { json: google(c.name, c.arguments) }; });
    s = code('Vertaal', 'vertaal.js', a, k); log.klaar.push(s[0].json);
    if (!(s[0].json.antwoord === null && s[0].json.vragen.length > 0 && s[0].json.stap < 4)) break;
  }
  return { a: code('Uit', 'uit.js', s, 0)[0].json, log };
}
const ok = (d) => ({ statusCode: 200, data: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [], structuredContent: d } }) });
const nee = (http, t) => ({ statusCode: http, data: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: t }], isError: true } }) });
const mail = (id, uur, x) => Object.assign({ id, threadId: 't' + id, internalDate: String(NU - uur * UUR), sender: 'a@voorbeeld.nl', toRecipients: ['b@voorbeeld.nl'], subject: 'O ' + id, snippet: 'foto&#39;s', labelIds: ['INBOX', 'L1'], addressDisplayNames: [{ emailAddress: 'a@voorbeeld.nl', displayName: 'Anna, bakker' }] }, x);
const LABELS = ok({ labels: [{ labelId: 'L1', name: 'NIEUWS' }] });
const zoek = (threads, x) => (n) => (n === 'list_labels' ? LABELS : ok(Object.assign({ threads }, x)));

test('zoeken: vorm van het lees-luik, nieuwste eerst, over gesprekken heen', () => {
  const { a, log } = vraag({ actie: 'mail_zoeken', query: 'bakker' }, zoek([{ id: 'T1', messageCount: 2, messages: [mail('m1', 5), mail('m2', 1)] }, { id: 'T2', messageCount: 9, messages: [mail('m3', 3)] }]));
  assert.deepEqual(a.mails.map((m) => m.id), ['m2', 'm3', 'm1']); assert.equal(a.aantal, 3);
  assert.deepEqual(a.mails[0], { id: 'm2', thread_id: 'tm2', datum: '2027-01-10T11:00:00.000Z', datum_lokaal: '2027-01-10T12:00:00+01:00', dag_lokaal: '2027-01-10', van: '"Anna, bakker" <a@voorbeeld.nl>', aan: 'b@voorbeeld.nl', cc: '', bcc: '', antwoord_aan: '', onderwerp: 'O m2', snippet: "foto's", labels: ['NIEUWS', 'INBOX'] });
  assert.deepEqual([a.niet_gegeven, a.onvolledige_gesprekken, a.weg], [['antwoord_aan'], [{ thread_id: 'T2', mails: 9, getoond: 1 }], 'google']);
  assert.deepEqual([log.neem[0].verzoeken, log.neem[0].eenheden, log.google[0].arguments.pageSize], [11, 701, 50]);
});
test('zoeken: {} = nul treffers zonder fout; max geldt voor mails', () => {
  const { a } = vraag({ actie: 'mail_zoeken', query: 'niets' }, (n) => (n === 'list_labels' ? LABELS : ok({}))); assert.deepEqual([a.aantal, a.mails.length, a.fout, a.druk], [0, 0, undefined, undefined]);
  const v = vraag({ actie: 'mail_zoeken', query: 'x', max: 2 }, zoek([1, 2, 3].map((i) => ({ id: 'T' + i, messageCount: 1, messages: [mail('m' + i, i)] })))); assert.deepEqual(v.a.mails.map((m) => m.id), ['m1', 'm2']);
});
test('zoeken: alleen wat zeker niet aan een verplicht stuk voldoet gaat eruit; bij OR of haakjes niets, en nooit alles', () => {
  const T = [{ id: 'T1', messageCount: 3, messages: [mail('van', 2, { sender: 'jan@bakkerij.nl', addressDisplayNames: [{ emailAddress: 'jan@bakkerij.nl', displayName: 'Ján de Boer' }] }), mail('ik', 1, { labelIds: ['SENT'] }), mail('oud', 24 * 40, { sender: 'jan@bakkerij.nl' })] }];
  const ids = (q) => vraag({ actie: 'mail_zoeken', query: q }, zoek(T)).a.mails.map((m) => m.id);
  assert.deepEqual(ids('from:jan@bakkerij.nl'), ['van', 'oud']); assert.deepEqual(ids('from:"jan de boer" newer_than:7d'), ['van']); assert.deepEqual(ids('from:me'), ['ik']);
  assert.deepEqual(ids('from:bakkerij after:2027/01/01'), ['van']); assert.deepEqual(ids('in:inbox'), ['van', 'oud']); assert.deepEqual(ids('-from:me'), ['ik', 'van', 'oud']);
  assert.deepEqual(ids('to:b@voorbeeld.nl'), ['ik', 'van', 'oud']); assert.deepEqual(ids('label:nieuws'), ['van', 'oud']); assert.deepEqual(ids('label:bestaat-niet'), ['ik', 'van', 'oud']);
  assert.deepEqual(ids('from:jan OR from:piet'), ['ik', 'van', 'oud']); assert.deepEqual(ids('(from:me to:x)'), ['ik', 'van', 'oud']); assert.deepEqual(ids('from:piet'), ['ik', 'van', 'oud']);
});
test('concepten: eigen lijst; spam: eerlijk nee zonder Google iets te vragen', () => {
  const d = vraag({ actie: 'mail_zoeken', query: 'in:draft offerte', max: 5 }, (n) => (assert.equal(n, 'list_drafts'), ok({ drafts: [{ id: 'r1', messageId: 'm9', threadId: 't9', date: '2027-01-10T10:00:00Z', subject: 'Offerte', plaintextBody: 'Beste  A,\nhierbij', labelIds: ['DRAFT'], toRecipients: ['b@voorbeeld.nl'] }] })));
  assert.deepEqual([d.a.mails[0].id, d.a.mails[0].onderwerp, d.a.mails[0].snippet, d.a.let_op], ['m9', 'Offerte', 'Beste A, hierbij', undefined]);
  const g = (stuk) => vraag({ actie: 'mail_zoeken', query: 'in:draft OR from:jan' }, (n) => (n === 'list_labels' ? LABELS : n === 'list_drafts' ? (stuk ? nee(503, 'x') : ok({ drafts: [{ id: 'r1', messageId: 'm9', date: '2027-01-10T11:30:00Z' }] })) : ok({ threads: [{ id: 'T', messageCount: 1, messages: [mail('m1', 3)] }] })));
  assert.deepEqual([g().a.mails.map((m) => m.id), g().log.neem[0].verzoeken, /zonder spam/.test(g().a.let_op), /zonder concepten en spam/.test(g(1).a.let_op)], [['m9', 'm1'], 21, true, true]);
  const s = vraag({ actie: 'mail_zoeken', query: 'in:spam x' }, () => { throw new Error('niet vragen'); }); assert.match(s.a.fout, /spammap/); assert.equal('mails' in s.a, false); assert.equal(s.log.neem[0].verzoeken, 0);
  assert.equal(vraag({ actie: 'mail_zoeken', query: 'x -in:spam -in:draft' }, zoek([])).log.google[0].name, 'search_threads');
});
test('fouten: 401, 403, 429 en isError in HTTP 200 zijn nooit "niets gevonden"', () => {
  for (const [r, druk, terug, uitkomst] of [[nee(401, 'Request had invalid authentication credentials.'), undefined, 11, 'geen toegang'], [nee(403, 'Request had insufficient authentication scopes.'), undefined, 11, 'geen toegang'], [nee(429, 'Too many requests'), true, 11, 'google druk'],
    [nee(200, 'Quota exceeded for quota metric'), true, 0, 'google druk'], [nee(200, 'Invalid argument'), undefined, 0, 'fout'], [{ error: { message: 'socket hang up' } }, undefined, 0, 'fout'], [{ statusCode: 200, data: '<html>' }, undefined, 0, 'fout'], [{ statusCode: 503, data: '' }, undefined, 11, 'fout']]) {
    const v = vraag({ actie: 'mail_zoeken', query: 'x' }, () => r), k = v.log.klaar[0];
    assert.ok(v.a.fout, JSON.stringify(v.a)); assert.equal('mails' in v.a, false); assert.equal(v.a.druk, druk); assert.deepEqual([k.terug, k.uitkomst], [terug, uitkomst], JSON.stringify(r)); if (druk) assert.ok(v.a.wacht_s > 0);
  }
  assert.equal(vraag({ actie: 'mail_lezen', id: 'm1' }, () => nee(401, 'invalid token')).a.toegang_weg, true);
});
test('teller: dag vol voor agenten zegt tot wanneer en stelt Google niets; een gesprek gaat door; teller weg is ook geen lege lijst', () => {
  const teller = (p) => (p.herkomst === 'gesprek' ? { ok: true, id: 1, wacht_ms: 0 } : { ok: false, reden: 'dag', deel: 'agent', tot: '2027-01-11T08:00:00Z', wacht_ms: 68400000 });
  const niet = () => { throw new Error('niet vragen'); };
  const v = vraag({ actie: 'mail_zoeken', query: 'x', herkomst: 'agent' }, niet, teller); assert.deepEqual([v.a.druk, v.a.dagbudget_op, v.a.wacht_s], [true, true, 68400]); assert.match(v.a.melding, /tot 09:00/); assert.equal('mails' in v.a, false);
  assert.equal(vraag({ actie: 'mail_zoeken', query: 'x' }, zoek([]), teller).a.aantal, 0);
  assert.match(vraag({ actie: 'mail_zoeken', query: 'x' }, niet, () => ({ ok: false, reden: 'dag', deel: 'gesprek', tot: '2027-01-11T08:00:00Z', wacht_ms: 1000 })).a.melding, /vanaf 09:00 kan het weer/);
  assert.equal(vraag({ actie: 'mail_zoeken', query: 'x' }, niet, () => ({ ok: false, reden: 'minuut', wacht_ms: 30500 })).a.wacht_s, 31);
  assert.equal(vraag({ actie: 'mail_zoeken', query: 'x' }, niet, () => ({ error: 'databank weg' })).a.druk, true);
});
test('mail lezen: tekst, en een concept via zijn eigen nummer; andere mail terug = fout', () => {
  const { a } = vraag({ actie: 'mail_lezen', id: 'm1' }, () => ok(mail('m1', 1, { plaintextBody: 'a  b \n\n c' }))); assert.deepEqual([a.id, a.tekst, a.tekst_afgekapt, a.niet_gegeven], ['m1', 'a b\nc', false, ['antwoord_aan']]);
  const c = vraag({ actie: 'mail_lezen', id: 'm9' }, (n, x) => (n === 'get_message' ? nee(200, "I can't use this email message because it's a draft.") : n === 'list_drafts' ? ok({ drafts: [{ id: 'r1', messageId: 'm8' }, { id: 'r2', messageId: 'm9' }] }) : (assert.equal(x.draftId, 'r2'), ok({ id: 'r2', messageId: 'm9', threadId: 't9', subject: 'O', plaintextBody: 'tekst' }))));
  assert.deepEqual([c.a.id, c.a.tekst, c.log.neem.map((n) => n.verzoeken)], ['m9', 'tekst', [1, 10, 1]]);
  assert.match(vraag({ actie: 'mail_lezen', id: 'm1' }, () => ok(mail('m2', 1))).a.fout, /andere mail/);
  assert.match(vraag({ actie: 'mail_lezen', id: 'm1' }, () => nee(200, 'Requested entity was not found.')).a.fout, /not found/);
});
test('gesprek: berichten met bijlagenamen, zonder verzonnen grootte; verdachte afzender = fout met Googles reden', () => {
  const g = vraag({ actie: 'mail_gesprek', draad: 'abcdef1234' }, () => ok({ id: 'abcdef1234', messages: [mail('m1', 2, { plaintextBody: 'x', attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf' }] }), mail('m2', 1)] })).a;
  assert.deepEqual([g.aantal, g.getoond, g.berichten[0].bijlagen[0]], [2, 2, { naam: 'a.pdf', mime: 'application/pdf', grootte: null, inline: null }]);
  assert.match(vraag({ actie: 'mail_gesprek', draad: 'abcdef1234' }, () => nee(200, "I can't use this email thread because the sender is suspicious.")).a.fout, /suspicious/);
});
test("meelopen: alleen id's, aantallen en tijd; concept en weggefilterd apart geteld", () => {
  const v = vraag({ stand: 'mee', actie: 'mail_zoeken', query: 'x', gewoon: { ms: 900, ids: ['m1', 'mis', 'con'], concepten: ['con'] } }, zoek([{ id: 'T', messageCount: 2, messages: [mail('m1', 1), mail('erbij', 2)] }]));
  const m = v.log.klaar[0].meting; assert.deepEqual([m.n_gewoon, m.n_google, m.mist, m.mist_concept, m.mist_filter, m.extra, m.zelfde_volgorde, m.gewoon_ms], [3, 2, ['mis'], 1, 0, ['erbij'], true, 900]);
  assert.doesNotMatch(JSON.stringify(m), /voorbeeld\.nl|O m1|foto/);
});
test('luik: schakelaar met geheugen bij een storing, en meelopen alleen in stand mee met een goed gewoon antwoord', () => {
  const g = {}, stand = (r) => new Function('$', '$input', '$getWorkflowStaticData', lees('luik-stand.js'))(() => ({ first: () => ({ json: { actie: 'mail_zoeken' } }) }), { first: () => ({ json: r }) }, () => g)[0].json.mcp_stand;
  assert.deepEqual([stand({ error: 'x' }), stand({ stand: 'mcp' }), stand({ error: 'x' }), stand({ stand: 'raar' }), stand({ stand: 'uit' })], ['uit', 'mcp', 'mcp', 'mcp', 'uit']);
  const mee = (st, a) => new Function('$', 'Date', lees('luik-mee.js'))((n) => (n === 'Stand' ? { isExecuted: st !== null, first: () => ({ json: { mcp_stand: st, actie: 'mail_zoeken', herkomst: 'agent', query: 'q', max: 5, mail_id: '', ml_draad: '', t0: NU - 700 } }) } : { first: () => ({ json: a }) }), Datum);
  const goed = { mails: [{ id: 'a', labels: ['DRAFT'], onderwerp: 'geheim' }, { id: 'b', labels: [] }] };
  assert.deepEqual([mee(null, goed), mee('uit', goed), mee('mcp', goed), mee('mee', { druk: true }), mee('mee', { fout: 'x', mails: [] })].map((x) => x.length), [0, 0, 0, 0, 0]);
  assert.deepEqual(mee('mee', goed)[0].json.mcp.gewoon, { ms: 700, lengte: 0, ids: ['a', 'b'], concepten: ['a'] });
});
test('bouw.py: het luik krijgt de weg langs Google, elke logregel de herkomst, en elke verbinding klopt', { skip: !fs.existsSync('/opt/data/mk-scripts/wv5171/luik-voor.json') }, () => {
  const { execFileSync } = require('child_process'), os = require('os'), uit = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wv5171-')), 'l.json');
  execFileSync('python3', [path.join(__dirname, '..', 'tools', 'n8n', 'gmail-mcp', 'bouw.py'), 'luik', '/opt/data/mk-scripts/wv5171/luik-voor.json', uit, 'PROEF']);
  const w = JSON.parse(fs.readFileSync(uit)), n = (x) => w.nodes.find((k) => k.name === x), volgt = (x, i) => w.connections[x].main[i || 0].map((d) => d.node);
  assert.deepEqual([volgt('Secret OK?'), volgt('Langs Google?', 1), volgt('Google antwoordt?', 1), volgt('Log mails')], [['Langs Google?'], ['Route actie'], ['Route actie'], ['Mee']]);
  const luxon = { fromISO: () => ({ plus: () => luxon.fromISO(), startOf: () => luxon.fromISO(), endOf: () => luxon.fromISO(), toFormat: () => '2027-01-10', toISO: () => 'x', isValid: true }) };
  const keur = (body) => new Function('$input', '$now', 'DateTime', 'require', n('Valideer verzoek').parameters.jsCode.replace(/const VINGERAFDRUKKEN = \[.*?\];/, "const VINGERAFDRUKKEN = [require('crypto').createHash('sha256').update('proef').digest('hex')];"))({ first: () => ({ json: { body } }) }, { setZone: () => ({ toFormat: () => '2027-01-10' }) }, luxon, require)[0].json;
  const K = (b) => { const r = keur(Object.assign({ secret: 'proef', actie: 'mail_zoeken', query: 'x' }, b)); return [r.ok, r.herkomst, r.mcp_kan]; };
  assert.deepEqual(K({}), [true, 'agent', true]); assert.deepEqual(K({ secret: 'proef~gesprek' }), [true, 'gesprek', true]); assert.deepEqual(K({ herkomst: 'pod:tripper' }), [true, 'pod:tripper', false]);
  assert.deepEqual(K({ account: 'doktersmaten' }), [true, 'agent', false]); assert.deepEqual(K({ secret: 'fout~gesprek' }), [false, 'gesprek', false]); assert.deepEqual(K({ actie: 'mail_bijlage', id: 'a' }), [true, 'agent', false]); assert.deepEqual(K({ herkomst: 'POD' }), [true, 'agent', true]);
});
test('pod: vaste code vraagt als pod:<deel>, een gesprek met David krijgt het luikgeheim met ~gesprek, een agent niet', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), i = src.indexOf('function laadDeel('), blok = src.slice(i, src.indexOf('\n}\n', i) + 2);
  const map = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wv5171d-')); fs.mkdirSync(path.join(map, 'server-delen')); fs.writeFileSync(path.join(map, 'server-delen', 'proef-deel.js'), 'module.exports = (S) => { const { appAgendaApi } = S; return { vraag: (b) => appAgendaApi(b, { timeoutMs: 5 }) }; };');
  const laadDeel = new Function('require', 'path', '__dirname', 'logError', 'KERN_DELEN', blok + '; return laadDeel;')(require, path, map, (a, e) => { throw e; }, new Set());
  const gezien = []; const d = laadDeel('proef-deel', { appAgendaApi: (b, o) => { gezien.push([b, o]); } }); d.vraag({ actie: 'mail_zoeken' }); d.vraag({ actie: 'x', herkomst: 'pod:eigen' });
  assert.deepEqual(gezien, [[{ herkomst: 'pod:proef-deel', actie: 'mail_zoeken' }, { timeoutMs: 5 }], [{ herkomst: 'pod:eigen', actie: 'x' }, { timeoutMs: 5 }]]);
  assert.doesNotThrow(() => laadDeel('proef-deel', { get appAgendaApi() { return () => {}; } }));   // een getter blijft zoals hij is
  const ctx = fs.readFileSync(path.join(__dirname, '..', 'server-delen', 'werklessen-context.js'), 'utf8'), k = ctx.indexOf('    if (j.app && !j.app.zelf && !bot) {'), stuk = ctx.slice(k, ctx.indexOf('\n    }\n', k) + 6);
  const env = (j, bot, geheim) => { const runOpts = { env: { A: '1' } }; new Function('j', 'bot', 'runOpts', 'basisOmgeving', stuk)(j, bot, runOpts, () => (geheim ? { N8N_WEBHOOK_AGENDA_API: geheim } : {})); return runOpts.env; };
  assert.deepEqual(env({ app: { kanaal: 'hoofd' } }, null, 'g'), { A: '1', N8N_WEBHOOK_AGENDA_API: 'g~gesprek' });
  for (const [j, b, g] of [[{}, null, 'g'], [{ app: { zelf: true } }, null, 'g'], [{ app: {} }, {}, 'g'], [{ app: {} }, null, '']]) assert.deepEqual(env(j, b, g), { A: '1' });
  for (const [f, w] of [['server.js', "herkomst: 'pod:bijlagen'"], ['server-delen/ovis-mail-fase-1b.js', "herkomst: 'pod:mail-app'"], ['server-delen/vandaag-dag-oogopslag-lezen.js', "herkomst: 'pod' }"]]) assert.ok(fs.readFileSync(path.join(__dirname, '..', f), 'utf8').includes(w), f);
});
