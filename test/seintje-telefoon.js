'use strict';
// wv5086: nagebootste pod-kant (de echte delen seintjes, seintje-onderwerp-later, wachtlus-rust, seintjes-direct-gebundeld, meldingen-fase3,
// nieuw-tab-dit-apparaat uit server-delen/) met een nagebootste telefoon en een eigen klok. De telefoon doet wat public/sw.js in socev-app doet:
// bij een push de stand vragen, weghalen wat niet in leven staat, tonen wat nieuw is. Voor test/seintje-opruim.test.js en het naspelen van een dag.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const WORTEL = process.env.TOETS_POD || path.join(__dirname, '..');
const MIN = 60 * 1000;
function maakWereld(start, opties) {
  const O = opties || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seintje-'));
  let nu = Date.parse(start), tnr = 0;
  const timers = [], audit = [], zoem = [], fouten = [];
  const EchteDate = Date;
  class NepDate extends EchteDate { constructor(...a) { if (a.length) super(...a); else super(nu); } static now() { return nu; } }
  const zet = (f, ms) => { const t = { id: ++tnr, op: nu + Math.max(0, ms || 0), f: f, unref() { return t; } }; timers.push(t); return t; };
  const weg = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const interval = (f, ms) => { const t = zet(function rond() { f(); t.op = nu + ms; timers.push(t); }, ms); return t; };
  const J = (f) => path.join(dir, f);
  const lees = (p, s) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return s; throw e; } };
  const schrijf = (p, o) => fs.writeFileSync(p, JSON.stringify(o));
  const PIX = 'pixel00000000000', PC = 'pc00000000000000';
  const register = { apparaten: [{ id: PIX, naam: 'Pixel', soort: 'reist', actief: true }, { id: PC, naam: 'Pc', soort: 'vast', actief: true }] };
  schrijf(J('push.json'), { versie: 1, apparaten: { [PIX]: { endpoint: 'https://fcm.googleapis.com/fcm/send/pixel', soorten: ['antwoord'], sleutel: 'k' } } });
  const jobs = {}, vragenPad = J('vragen.json');
  let onder = false, wachtrij = null, scherm = [], S = null;

  // de Node-omgeving van de delen: eigen klok, timers en fetch
  function laad(naam, s) {
    const code = fs.readFileSync(path.join(WORTEL, 'server-delen', naam + '.js'), 'utf8');
    const m = { exports: {} };
    new Function('module', 'exports', 'require', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'fetch', 'AbortSignal', code)(m, m.exports, require, NepDate, zet, weg, interval,
      async (url, o) => { if (/pixel$/.test(url)) wachtrij = { urgentie: o.headers.Urgency }; return { status: 201, text: async () => '' }; }, { timeout: () => undefined });
    return m.exports(s);
  }
  function pod() {
    timers.length = 0;
    const fsNep = Object.assign({}, fs, { existsSync: (p) => /-uit$/.test(p) ? false : fs.existsSync(p) });
    S = { podMap: WORTEL, require: require, fs: fsNep, path: path, crypto: crypto, jobs: jobs, APP_DATA: dir, APP_PUSH: J('push.json'), APP_GEZIEN: J('gezien.json'), APP_UIT: J('app-uit'), APP_PUSH_HOSTS: [/^fcm\.googleapis\.com$/],
      APP_PUSH_WACHT_MS: 20000, APP_PUSH_TTL_S: 21600, APP_PUSH_MELD_TIK_MS: 5 * MIN, APP_PUSH_MELD_MS: 60 * MIN, APP_MELD_DAGEN: 14, APP_VRAAG_GELDIG_MS: 72 * 60 * MIN,
      BERICHT_BEZIG_MAX: 3, BERICHT_BUNDEL_MS: 10 * MIN, BERICHT_HERPLAN_MS: 30000, BERICHT_INVOER_MS: 2 * MIN, BERICHT_KIJKT_MARGE_MS: 8000, BERICHT_KIJKT_MS: MIN, BERICHT_KANALEN: { hoofd: true, machinekamer: true },
      APP_KANAAL_VAN_CHAT: {}, APP_KNOP_KANALEN: { hoofd: true, machinekamer: true }, APP_NIEUW_MAX_MS: 7 * 24 * 60 * MIN, DEFAULT_WS: 'w', APP_SEINTJE_TAB_MS: 24 * 60 * MIN, APP_SEINTJE_EXTRA_DOEL: { tedoen: { kanaal: 'hoofd', bronnen: ['actielijst'] } }, VAULT: dir, VV: () => null, vjGroep: null,
      appStaat: { tellers: {}, aanwezig: {}, vapid: { key: 'x', publiek: 'p', op: nu } }, appAudit: (o) => audit.push(Object.assign({ t: nu }, o)), logError: (w, e) => fouten.push(w + ': ' + (e && e.message || e)),
      appRegister: () => register, appGoedkeurder: (r) => r.apparaten[0], appNoodApparaat: () => false, appRolOk: () => Promise.resolve(true), appLeesStreng: lees, appSchrijfJson: schrijf, appSha: () => 'k', mlToonAan: () => false,
      appTeller: () => true, appApparaat: () => register.apparaten[0], appStuur: (res, st, j) => { res.uit = j; }, appWeiger: (res, st) => { res.uit = { fout: st }; }, appConfig: () => ({ herkomst: 'https://app.socev.dev' }),
      appVragen: () => lees(vragenPad, {}), appAntwoord: (r) => r && r.antwoord || null, appAgendaKnoppen: () => ({}), appGezien: () => ({}), appUitvoer: (j) => String((j.result || {}).output || ''),
      appSlot: () => Promise.resolve({ open: true }), berichtNieuwLaatst: () => tel.poll, berichtIndex: () => tel.idx, berichtIndexBewaar: () => {}, berichtPushGewenst: () => 1, codeIdVanKanaal: (k) => (/^code-(.+)$/.exec(k) || [])[1] || null,
      appKlok: () => '', appMeldingen: async () => ({ gelezen: false, fouten: [] }), appMeldKaartenOpen: () => [], appVraagHandeling: () => null, appGevoelig: () => null };
    for (const n of ['seintjes', 'seintje-onderwerp-later', 'wachtlus-rust-zoemen-verandert', 'meldingen-fase3', 'seintjes-direct-gebundeld', 'nieuw-tab-dit-apparaat']) {
      Object.assign(S, laad(n, S));
      if (n === 'seintjes') { S.appVapid = async () => ({ key: 'x', publiek: 'p', op: nu }); S.appVapidJwt = () => 'jwt'; }
      if (n === 'nieuw-tab-dit-apparaat') S.APP_GEZIEN = J('gezien.json');
    }
  }
  const tel = { poll: {}, idx: {} };
  pod();
  S.appSchrijfJson(J('push.json'), Object.assign(lees(J('push.json')), {}));
  const leeg = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  // wat public/sw.js doet
  async function bezorg() {
    if (onder || !wachtrij) return;
    wachtrij = null;
    const res = { _app: {} };
    await S.appSeintjeStand({ headers: { 'x-app-seintje': '2.' + crypto.randomBytes(8).toString('hex') } }, res, register);
    const u = res.uit;
    if (u.leven) scherm = scherm.filter((x) => u.leven.indexOf(x.soort) >= 0 || x.soort === 'betalen');
    else if (u.toon === false) { scherm = scherm.filter((x) => x.soort === 'betalen'); return; }   // een pod van vóór wv5086: alles of niets
    if (u.herhaal) return;
    (u.soorten || []).forEach((s) => { scherm = scherm.filter((x) => x.soort !== s).concat([{ soort: s, op: nu }]); zoem.push({ t: nu, soort: s }); });
    if (!u.leven && !(u.soorten || []).length && u.toon !== false) { scherm.push({ soort: '(lege zin)', op: nu }); zoem.push({ t: nu, soort: '(lege zin)' }); }
  }
  async function naar(eind) {
    await leeg();
    for (;;) {
      await bezorg(); await leeg();
      timers.sort((a, b) => a.op - b.op || a.id - b.id);
      if (!timers.length || timers[0].op > eind) break;
      const t = timers.shift(); nu = Math.max(nu, t.op); t.f(); await leeg();
    }
    nu = eind; await bezorg(); await leeg();
  }
  const w = {
    S: () => S, nu: () => nu, naar: naar, verder: (min) => naar(nu + min * MIN), bezorg: async () => { await bezorg(); await leeg(); },
    async antwoord(kanaal, o) {
      const id = o.id || crypto.randomBytes(8).toString('hex'), vraag = o.vraag ? { hash: 'h1' } : null;
      jobs[id] = { created: o.getypt || nu - 5000, done_at: nu, status: 'done', result: { ok: o.ok !== false, output: o.tekst || 'Klaar.' }, app: { kanaal: kanaal, soort: o.typ, apparaat: o.van || PIX, vraag: vraag } };
      if (vraag) w.vraag(id, kanaal);
      S.appPushNaBeurt(id); await leeg();
      return id;
    },
    vraag(id, kanaal) { const v = lees(vragenPad, {}); v[id + ':h1'] = { kanaal: kanaal, t: new Date(nu).toISOString(), antwoord: null }; schrijf(vragenPad, v); },
    async bericht(kanaal, o) {
      const id = o.id || crypto.randomBytes(8).toString('hex');
      tel.idx[id] = { t: new Date(nu).toISOString(), kanaal: kanaal, bron: o.bron || 'briefing', klasse: o.klasse || 'normaal', soort: o.vraag ? 'vraag' : 'dag', vraag_hash: o.vraag ? 'h1' : undefined, push: null };
      if (o.vraag) w.vraag(id, kanaal);
      const plan = S.berichtPushPlan(id, kanaal, o.klasse || 'normaal', true);
      if (plan.direct) await S.berichtPushNu(kanaal, [id]);
      await leeg();
      return id;
    },
    async voorjou(moment) { await S.appPushAlle('antwoord', 'voor jou ' + moment, (id) => S.appPushMag(id), { soort: 'voorjou' }); await leeg(); },
    beantwoord(id) { const v = lees(vragenPad, {}); v[id + ':h1'].antwoord = { job: 'x', gestart: true, keuze: 'ja', t: new Date(nu).toISOString() }; schrijf(vragenPad, v); if (S.appPoetsPlan) S.appPoetsPlan(); },
    ziet(kanaal, wie, punten) { S.appStaat.aanwezig[wie === 'pc' ? PC : PIX] = nu; S.appGezienDavidZet({ id: wie === 'pc' ? PC : PIX }, kanaal, nu, punten); },
    invoer(wie) { S.appStaat.aanwezig[wie === 'pc' ? PC : PIX] = nu; },
    bezig(aan) { if (aan) { const f = () => { S.appStaat.aanwezig[PC] = nu; w._b = zet(f, 30000); }; f(); } else weg(w._b); },
    telefoonOpen() { nu += 40 * 1000; tel.poll[PIX] = nu; scherm = scherm.filter((x) => false); },
    offline(x) { onder = x; }, herstart() { pod(); },
    tik: (soort) => { const res = S.appSeintjeRaak(PIX)[soort]; return { bericht: res && res.id, r: res && res.r }; },
    opTelefoon: () => scherm.map((x) => x.soort).sort(), schermRuw: () => scherm, zoemen: () => zoem, audit: () => audit, fouten: () => fouten, jobs: jobs, PIX: PIX, PC: PC,
  };
  return w;
}
module.exports = { maakWereld, MIN };
